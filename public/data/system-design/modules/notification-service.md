## What and why

"Your code is 482913." "Your parcel has arrived." "50% off this weekend."

Every app sends messages like these. At first, each service does it alone: the order service sends emails, and the login service sends text messages. Then the problems begin:

- Five teams write the same email code five times.
- A customer switched off advertising, but one of the five services does not know about it.
- The email company is slow, and suddenly **checkout** is slow too.

> **In one minute:** All services send their wishes to one notification service. It checks what the user wants to receive and puts the messages into separate queues. Workers then send them through other companies. Urgent messages get their own queue, so that advertising can never delay a login code.

Think of a post office. You hand in a letter and leave. The post office decides whether it goes by plane or by van. Express letters do not wait behind a mountain of advertising.

## What must it do?

### Functional requirements

1. Send messages by **email**, **SMS** and **push** (the small messages on your phone's screen).
2. Let users choose what they want to receive.
3. Use templates, such as "Hello {name}, your order {id} is on its way".
4. Show the status: waiting, sent, delivered or failed.

### Non-functional requirements

- **Important messages must not get lost.** A receipt or a login code has to arrive.
- **Urgent means urgent.** We want to hand over a login code within about 3 seconds, even during a big sale.
- **No duplicates.** Nobody wants the same SMS twice.
- **Separate problems.** If email is broken, SMS must still work.

## Estimation

Assumption: 10 million messages per day. That is 5 million push messages, 3 million emails and 2 million SMS.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Average | 10 million / 100,000 seconds | **100 per second** |
| Busiest time | 100 × 10 | **1,000 per second** |
| Storage per day | 10 million × 1 KB | **10 GB** |
| Storage for 90 days | 10 GB × 90 | **900 GB** |

We multiply by 10 here and not by 5, because advertising is sent to many people at once.

**So we need:**

- A queue, because messages come in big waves.
- Several workers, because sending is slow.
- A plan for old data, because 900 GB is a lot for messages that nobody reads again.

Now think about money. If one SMS costs ₹0.20, then 2 million per day cost **₹400,000 per day**. Sending an SMS twice by mistake is not only annoying, but also expensive.

## API design

Other services can send an event through Kafka, or call us directly:

```http
POST /api/v1/notifications
Content-Type: application/json

{
  "eventId": "order-42-shipped",
  "userId": 7,
  "template": "ORDER_SHIPPED",
  "category": "ORDER",
  "values": { "orderId": "42" }
}
```

```http
HTTP/1.1 202 Accepted
```

**202** means, "I have your request, and I will take care of it." It does not mean that the message was sent.

- `eventId` must be the same if the caller tries again. We use it to find duplicates.
- The caller does **not** say "send an SMS". It says what happened, and we decide how to tell the user.

Users change their choices with `PUT /api/v1/me/notification-settings`.

## Data model

**What the user wants:**

| user_id | category | email | sms | push |
| :--- | :--- | :--- | :--- | :--- |
| 7 | ORDER | yes | no | yes |
| 7 | MARKETING | no | no | no |

**Every message that we send:**

```sql
CREATE TABLE notifications (
    id          BIGINT PRIMARY KEY,
    event_id    VARCHAR(64) NOT NULL,
    user_id     BIGINT NOT NULL,
    channel     VARCHAR(10) NOT NULL,
    status      VARCHAR(12) NOT NULL,
    provider_id VARCHAR(100) NULL,
    created_at  TIMESTAMP NOT NULL,
    UNIQUE KEY uk_event (event_id, user_id, channel)
);
```

The unique rule is our protection against duplicates. The same event can exist only once for each user and channel.

**The phones of a user:** a table with `user_id` and `device_token`. A token is the address of one app on one phone. A user can have several.

## Simple design

```mermaid
flowchart TD
    O["Order service"] --> N["Notification service"]
    N --> D[("MySQL")]
    N --> E["Email company"]
    N --> S["SMS company"]
    N --> P["Apple and Google"]
```

We do not send emails or SMS ourselves. Special companies do that. For push messages, we must go through **Apple** (its service is called APNs) and **Google** (FCM). There is no other normal way to a phone.

For a small app, this design is fine.

## What breaks as traffic grows

1. **One slow company stops everything.** The email company needs 5 seconds for each call. All our threads wait for it, and nobody gets an SMS either.
2. **Advertising blocks login codes.** The marketing team sends 2 million messages. A user who wants to log in waits behind all of them for an hour.
3. **Duplicates.** A worker sends an SMS and crashes before it can save that. The message is handled again, and the user gets a second SMS.
4. **Too fast for the others.** The SMS company allows 200 per second. We send 1,000, and it refuses most of them.

## Final architecture

```mermaid
flowchart TD
    A["Other services"] --> N["Notification service"]
    N --> D[("Settings and history")]
    N --> H["Urgent queues"]
    N --> L["Normal queues"]
    H --> W1["Workers for email, SMS, push"]
    L --> W2["Workers for email, SMS, push"]
    W1 --> C["Email, SMS and push companies"]
    W2 --> C
    C -.->|"Delivered?"| B["Status receiver"]
    B --> D
```

- The **notification service** checks settings, fills in the template and chooses the queue.
- There are **separate queues** for each channel and each level of urgency.
- **Workers** take messages from their queue and call the companies.
- The **status receiver** gets the news about what happened later.

## Deep dive 1: separate queues

This is the heart of the design. Look at a supermarket. If there is only one checkout, a person with one bottle of water waits behind ten full trolleys. So there is an express checkout.

We separate in two ways.

### By channel

| Queue | If its company has a problem |
| :--- | :--- |
| Email | Emails wait. SMS and push continue |
| SMS | SMS wait. Email and push continue |
| Push | Push messages wait. The others continue |

This is the **bulkhead** idea from the Circuit Breakers lesson.

### By urgency

| Level | Examples | Goal |
| :--- | :--- | :--- |
| Urgent | Login code, fraud warning | A few seconds |
| Normal | Order shipped, receipt | A few minutes |
| Low | Advertising | Hours are fine |

Each level has its own queue **and its own workers**. If all levels shared the workers, they would be busy with advertising when a login code arrives.

```mermaid
flowchart TD
    M["2 million ads"] --> L["Low queue"]
    O["1 login code"] --> H["Urgent queue"]
    L --> WL["Workers for ads: busy for an hour"]
    H --> WH["Workers for urgent: free"]
    WH --> S["Sent within seconds"]
```

### Do not go too fast

The SMS company allows 200 per second. So our workers together must stay below that. We already designed the tool for this: a **token bucket** in Redis, shared by all workers. If there is no coin, the worker waits a moment.

Keep some of the 200 for urgent messages. For example, advertising may use at most 150.

## Deep dive 2: no duplicates, and nothing lost

### The dangerous moment

```mermaid
sequenceDiagram
    participant K as Kafka
    participant W as Worker
    participant D as MySQL
    participant S as SMS company
    K->>W: Event order-42-shipped
    W->>D: Save as SENDING
    W->>S: Send the SMS
    S-->>W: Accepted, my ID is abc
    Note over W: What if it crashes here?
    W->>D: Set to SENT, ID abc
```

If the worker crashes at the marked place, the row says `SENDING`. When the event comes again, we do not know whether the SMS was sent.

There is no perfect answer, because the SMS company is outside our database. We choose for each kind of message:

| Kind | If we do not know | Why |
| :--- | :--- | :--- |
| Login code | Send it again | A second code is better than none |
| Advertising | Do not send it again | A missing ad hurts nobody |
| Receipt | Ask the company, or send it again | It must arrive |

Some companies accept an **idempotency key**. Then use the ID of our row, and the company itself prevents the duplicate.

### "Accepted" is not "delivered"

When the SMS company answers "accepted", it only means that the company has our message. The phone may be off, or the number may be wrong.

Minutes later, the company calls **us** and says "delivered" or "failed". Such a call from another company is named a **webhook**.

```mermaid
stateDiagram-v2
    [*] --> WAITING
    WAITING --> SENDING
    SENDING --> SENT: The company accepted it
    SENT --> DELIVERED: Webhook says yes
    SENT --> FAILED: Webhook says no
    SENDING --> FAILED: Several attempts did not work
```

**Check who is calling.** Anyone could send us a false "delivered". The companies sign their calls, and we must check the signature.

## What the user wants

Before a message goes into a queue, we ask:

1. **Is it a security message?** Send it, whatever the settings say. A user cannot switch off the warning "Your password was changed".
2. **Does the user want this category on this channel?** If not, stop.
3. **Is it night for this user?** Then keep normal and low messages until the morning. For this, we need the user's time zone.
4. **Did they get many messages today?** Then leave out the advertising.

In many countries, the law says that you need permission for advertising, and that people must be able to stop it easily.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| The SMS company is down for a moment | Try again with waiting time in between |
| It is down for longer | A circuit breaker opens. Urgent messages go to a second company |
| A message fails again and again | Move it to a dead-letter queue and tell a person |
| The app was deleted from a phone | Google or Apple says that the token is no longer valid. Delete it |
| An email address does not exist | Stop sending there. Too many bad addresses harm your good name |
| A login code is 10 minutes old | Do not send it any more. It has expired |

The last one is easy to forget. After an outage, thousands of old codes may be waiting in the queue. Give each message a time after which it is useless.

**Why a second SMS company?** Without login codes, nobody can log in. It costs more, but for this one kind of message it is worth it.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Ask: which channels? How urgent? May users choose? |
| 5 to 10 min | Maths: 100 per second on average, 1,000 at the peak |
| 10 to 20 min | Simple design, then show how one slow company stops it |
| 20 to 35 min | Separate queues, and then duplicates |
| 35 to 45 min | Second company, webhooks and user settings |

**Tell the story of the login code** that waits behind 2 million ads. Everyone understands at once why we need separate queues.

## Spring Boot connection

The worker for urgent SMS:

```java
@Component
public class UrgentSmsWorker {

    private final NotificationRepository notifications;
    private final SmsSender sms;

    public UrgentSmsWorker(NotificationRepository notifications, SmsSender sms) {
        this.notifications = notifications;
        this.sms = sms;
    }

    @RetryableTopic(attempts = "3")
    @KafkaListener(topics = "sms-urgent", groupId = "sms-urgent-workers")
    public void send(SmsCommand command) {
        if (command.expiresAt().isBefore(Instant.now())) {
            return;   // Too old to be useful
        }

        // Creates the row if it is new. Returns the row in both cases
        Notification row = notifications.findOrCreate(
                command.eventId(), command.userId(), "SMS");
        if (row.isAlreadySent()) {
            return;   // A duplicate
        }

        String providerId = sms.send(command.phone(), command.text(), row.getId());
        notifications.markSent(row.getId(), providerId);
    }
}
```

- The topic is `sms-urgent`. For advertising, there is another topic with another group and its own workers.
- First we check the time, and then we check for duplicates.
- We give `row.getId()` to the SMS company as the idempotency key, if it supports one.
- If `sms.send` fails, the exception goes up, and Spring tries again later.
- `findOrCreate` and `markSent` are our own methods. The first one uses the unique rule of the table.

Inside `SmsSender`, we use what we learned in Stage 4:

```java
@CircuitBreaker(name = "smsMain", fallbackMethod = "useSecondCompany")
public String send(String phone, String text, long key) {
    return mainCompany.send(phone, text, key);
}

private String useSecondCompany(String phone, String text, long key, Throwable error) {
    return secondCompany.send(phone, text, key);
}
```

**Think about this:** after a **timeout**, we do not know whether the first company sent the SMS. If the second one sends it too, the user gets two. For a login code, that is fine.

## Real-world example

Think of what happens when you order something online. This is an illustrative example. The order service sends **one** event, `OrderConfirmed`. The notification service turns it into:

- a push message, right away,
- an email with the receipt, a minute later,
- no SMS, because this user has switched SMS off.

The order service knows nothing about these three decisions. If the company adds WhatsApp messages next year, the order service does not change at all.

For sending, companies often use services such as **Twilio** for SMS and **SendGrid** or **Amazon SES** for emails.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Queues instead of direct calls | A slow company does not stop us | Messages arrive a little later |
| Many separate queues | Urgent messages are never blocked | More things to run |
| A second SMS company | Logins work during an outage | More money and more code |
| Sending again when we do not know | Important messages arrive | Sometimes a duplicate |

**For a small app**, one queue and one worker are enough. Add the second queue when you start sending advertising.

## Confusion trap

### Mistake 1: "The company answered 202, so the user has the message"
**Wrong idea:** Accepted means delivered.
**Correct idea:** It only means that the company will try. The webhook tells you what really happened.

### Mistake 2: "One queue with priorities is enough"
**Wrong idea:** The urgent ones just go to the front.
**Correct idea:** Kafka has no priorities inside a topic. And even with them, the workers could all be busy with slow ads. Use separate queues and separate workers.

### Mistake 3: "Users can switch off everything"
**Wrong idea:** The settings always win.
**Correct idea:** Security messages, such as "Your password was changed", must be sent anyway.

## Interview tip

**Question:** "How do you make sure that a login code arrives quickly during a big advertising campaign?"

**A strong answer:**

> I would use separate queues and separate workers for each level of urgency. The campaign fills the low queue, but the workers for urgent messages have nothing to do with it. The SMS company also has a limit, so I would reserve a part of it for urgent messages. If the company is down, a circuit breaker sends login codes through a second company. Each message has an expiry time, so old codes are not sent after an outage.

**Follow-up questions:**

- "How do you prevent duplicates?" With a unique rule on event, user and channel, and with an idempotency key for the company.
- "How do you send 2 million ads?" Read the users in groups of 1,000, put them into the low queue and send as fast as the companies allow.
- "How do you know that a push message was seen?" Often you do not. The app can tell you when the user taps on it.

## Key takeaways

1. **One** service should handle all notifications for all others.
2. Callers say **what happened**. The notification service decides how to tell the user.
3. Separate queues by **channel**, so that one slow company does not stop the rest.
4. Separate queues and workers by **urgency**, so that ads never block login codes.
5. A **unique rule** on event, user and channel prevents most duplicates.
6. **Accepted** is not **delivered**. Webhooks bring the real result.
7. Respect the user's settings, but always send security messages.
8. Give messages an expiry time, and have a second company for login codes.

## Quick check

### Why should the order service not call the email company directly?
If the email company were slow, checkout would be slow too. Every team would also have to write the same code.

### Why do urgent messages need their own workers, and not only their own queue?
Shared workers could all be busy with advertising when a login code arrives.

### What does 202 from an SMS company mean?
It has accepted the message and will try to send it. It has not been delivered yet.

### A worker crashes right after sending an SMS. What can happen?
The message is handled again, and the user may get a second SMS. An idempotency key can prevent this.

### The SMS company allows 200 per second. How do several workers respect this together?
They share a token bucket in Redis.

### Should a user be able to switch off "Your password was changed"?
No. It is a security message and protects the user.

## Next

**WhatsApp.** We can now send messages from a system to people. Next, you will design a system in which billions of messages go from person to person, in both directions, and arrive within a second.
