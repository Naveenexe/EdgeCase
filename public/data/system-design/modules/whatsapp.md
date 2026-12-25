## What and why

Asha writes "Are you coming?" and Ravi's phone buzzes a moment later. It feels like magic. But think about what can go wrong:

- Ravi's phone is switched off.
- Asha is in a train, and her connection drops while she sends.
- They are connected to two different servers.
- There are 20 million other people online at the same time.

In the last lesson, one system sent messages to many people. Now people send messages to each other, in both directions, and expect every single one to arrive.

> **In one minute:** Every phone keeps an open connection to one of our servers. A message is first saved and then passed to the server that holds the other person's connection. If that person is offline, the message waits. Small ticks tell the sender how far it got.

Think of a post office where every customer has an open phone line to one clerk. The clerk writes your message into a book, looks up which clerk talks to your friend, and hands it over.

## What must it do?

### Functional requirements

1. Send a text to one person, and see it arrive at once.
2. Send a text to a group of up to about 1,000 people.
3. Deliver messages later if someone is offline.
4. Show ticks: **sent**, **delivered** and **read**.
5. Send photos and videos.

### Non-functional requirements

- **Never lose a message** after the sender has seen the first tick.
- **Fast:** well under a second if both people are online.
- **In the right order** inside each chat.
- **Private:** only the two people can read the text, and not even we can.

Calls, stories and payments are left out. In an interview, say so. It shows that you can choose what matters.

## Estimation

Assumptions:

- 50 million people use it per day.
- Each sends 40 messages per day.
- At the busiest time, 20 million are connected.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Messages per day | 50 million × 40 | **2 billion** |
| Per second | 2 billion / 100,000 | **20,000** |
| Busiest time | 20,000 × 3 | **60,000 per second** |
| Storage per day | 2 billion × 200 bytes | **400 GB** |
| Servers for connections | 20 million / 50,000 each | **400 servers** |

**So we need:**

- A database that can take 60,000 writes per second. One MySQL primary is not enough here.
- Hundreds of servers that do little more than hold open connections.
- A way to find out which of these 400 servers a person is connected to.

This is the first case study in which the numbers really demand a spread-out database.

## API design

Phones use a **WebSocket**, because both sides talk. The messages are small pieces of JSON.

**The phone sends a message:**

```json
{
  "type": "SEND",
  "clientId": "7c1e-44",
  "chatId": 5001,
  "text": "Are you coming?"
}
```

**The server confirms that it was saved:**

```json
{
  "type": "SENT",
  "clientId": "7c1e-44",
  "messageId": 88123
}
```

**Later, the server reports the status:**

```json
{ "type": "STATUS", "messageId": 88123, "status": "DELIVERED" }
```

`clientId` is created by the **phone**. It is our idempotency key. If the phone sends the same message again, we recognise it.

Loading old messages is a normal request:

`GET /api/v1/chats/5001/messages?after=88100&limit=50`

## Data model

We always ask the same question: "Give me the messages of chat 5001, in order." You know from the SQL vs NoSQL lesson which family fits: **wide-column**, such as Cassandra.

```sql
CREATE TABLE messages (
    chat_id    bigint,
    bucket     int,
    message_id bigint,
    sender_id  bigint,
    body       blob,
    PRIMARY KEY ((chat_id, bucket), message_id)
);
```

This is Cassandra's language, and it looks like SQL:

- `(chat_id, bucket)` decides on which server the messages are. All messages of one chat and one month are together.
- `message_id` keeps them in order.
- `bucket` is the month, such as 202606. Without it, a very old and busy chat would grow too large for one place.

Two more pieces:

- **MySQL** keeps users, chats and group members. This data is small and linked.
- **Redis** knows who is connected where: `online:ravi` → `server-14`. The entry has a TTL of 90 seconds, and heartbeats renew it.

## Simple design

With one server, everything is easy, because both people are connected to it:

```mermaid
flowchart TD
    A["Asha"] <-->|"WebSocket"| S["Chat server"]
    B["Ravi"] <-->|"WebSocket"| S
    S --> D[("Database")]
```

The server gets the message, saves it and passes it on. For up to some thousands of people, this works.

## What breaks as traffic grows

1. **Two servers.** Asha is on server 1 and Ravi on server 14. Server 1 has no connection to Ravi.
2. **Lost confirmations.** The message was saved, but Asha's train enters a tunnel before she gets the tick. Her phone sends it again, and Ravi sees it twice.
3. **People who are offline.** If we only pass messages on, they are lost.
4. **Large groups.** One message to 1,000 people becomes 1,000 deliveries.
5. **Large files.** A video of 15 MB on the same connection blocks all small messages behind it.

## Final architecture

```mermaid
flowchart TD
    P["Phones"] <--> LB["Load balancer"]
    LB <--> C["Chat servers: 400"]
    C --> R["Redis: who is where?"]
    C --> M[("Cassandra: messages")]
    C --> K["Kafka: group messages"]
    K --> W["Group workers"]
    W --> C
    W --> N["Push to Apple and Google"]
```

- **Chat servers** hold connections. They have almost no other job.
- **Redis** tells us which server a person is on.
- **Cassandra** keeps the messages.
- **Group workers** deliver group messages, so that the sender's connection is not blocked.
- **Push** wakes up phones that are offline.

## Deep dive 1: the journey of one message

### Both are online

```mermaid
sequenceDiagram
    participant A as Asha
    participant S1 as Server 1
    participant D as Cassandra
    participant S2 as Server 14
    participant R as Ravi
    A->>S1: Are you coming?
    S1->>D: Save it
    D-->>S1: Saved
    S1-->>A: One tick (sent)
    Note over S1: Redis: Ravi is on server 14
    S1->>S2: Message for Ravi
    S2->>R: Are you coming?
    R-->>S2: I have it
    S2-->>S1: Delivered
    S1-->>A: Two ticks
```

**The order matters.** We save first, and only then do we send the first tick. The tick is a promise: "We have your message, and it will not get lost." If we sent the tick first and then crashed, we would break our promise.

### What do the ticks mean?

| Tick | Meaning | Who reports it? |
| :--- | :--- | :--- |
| One | The server has saved it | The server |
| Two | Ravi's **phone** has it | Ravi's phone |
| Two, in blue | Ravi has **opened** the chat | Ravi's phone |

### Ravi is offline

1. The message is saved, and Asha sees one tick.
2. Redis has no entry for Ravi.
3. We ask Apple or Google to show, "You have new messages".
4. In the evening, Ravi opens the app. It says, "The last message I have is 88100."
5. The server sends everything after that number.
6. Ravi's phone confirms, and Asha sees two ticks.

Step 4 is called **catching up**. The app does it after **every** new connection. So even if a message got lost on the way, it is found again here.

**This makes the whole design much easier.** Passing a message on quickly is only an attempt. If it fails, nothing is lost, because catching up repairs it.

### Asha's phone sends the message twice

Her phone did not get the tick, so it sends the message again with the same `clientId`. The server remembers for some time which `clientId` belongs to which message. It finds the old message and sends the tick once more. Ravi sees one message.

The phone also protects itself: if a message with a known ID arrives, it is ignored.

## Deep dive 2: order and groups

### In which order?

You might want to sort by the time on the phones. But phone clocks are often wrong. A phone that is 5 minutes slow would put answers before their questions.

So the **server** gives the order. We only need the order **inside one chat**. Nobody cares whether Asha's message came before the message of a stranger in Brazil. This freedom is what lets us split the work.

For the numbers, we can use Snowflake IDs, which grow with time. If two servers create IDs at almost the same moment, their order can differ slightly from the real one. For a chat, that is fine. What matters is that both people see the **same** order.

If you need it exactly right, let one server handle all messages of a chat, chosen by the chat's ID.

### Messages to a group

Asha writes to a group with 200 people. **We save the message only once**, because everybody reads the same chat.

Then a worker does the rest:

```mermaid
flowchart TD
    A["Save the message once"] --> B["Kafka: message 88200 for group 99"]
    B --> C["Worker reads the 200 members"]
    C --> D{"Who is online?"}
    D -->|"120 are"| E["Send it to their servers"]
    D -->|"80 are not"| F["Send a push message"]
```

Asha gets her first tick right after step 1. She does not wait for 200 deliveries.

**Why is there a limit on the size of a group?** A message to 1,000 people means up to 1,000 deliveries and 1,000 confirmations. With 10 active writers, this grows quickly. For a channel with a million followers, you need another design. The next lesson shows it.

## Photos and privacy

### Photos

A photo does not travel through the chat connection:

1. The phone uploads the photo to object storage, with a pre-signed URL.
2. It sends a normal small message with the link.
3. The other phone downloads the photo.

```mermaid
flowchart TD
    A["Asha's phone"] -->|"1. Large file"| S["Object storage"]
    A -->|"2. Small message with the link"| C["Chat servers"]
    C --> B["Ravi's phone"]
    S -->|"3. Download"| B
```

The chat stays fast, even while a video of 100 MB is uploading.

### End-to-end encryption

The message is locked on Asha's phone and unlocked on Ravi's. Our servers see only strange characters. Even if someone steals our database, they cannot read the texts.

Think of a box with a special lock. Ravi gave everyone open locks, but only he has the key. Asha puts her letter into the box and snaps the lock shut. After that, not even she can open it.

**What does this change for us?**

- We cannot search in messages on the server. The phone must do it.
- We cannot check them for spam by reading them.
- The push message can only say "New message", or the phone must unlock the text itself.

For real encryption, never invent your own method. Use a well-known one, such as the **Signal protocol**.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| A chat server crashes | 50,000 phones reconnect to others. They wait a random time first, and then catch up |
| Redis has an old entry | Server 14 answers, "Ravi is not here". Treat him as offline |
| Redis is down | Messages are still saved. Phones ask for news themselves for a while |
| A Cassandra server fails | Each message is stored three times. The others continue |
| Apple or Google push fails | Nothing is lost. The message arrives when the app is opened |

### "Online" and "last seen"

This looks harmless, but it is not. If Asha has 500 contacts, and we tell all of them each time she opens the app, then one tap causes 500 messages. With millions of users, this is more traffic than the chats themselves.

**The fix:** tell only the people who are looking at a chat with Asha right now.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: single chats, groups, ticks, offline. No calls |
| 5 to 10 min | Maths: 60,000 per second, 400 servers for connections |
| 10 to 20 min | WebSocket, the messages table and one server |
| 20 to 35 min | Two servers, then the journey online and offline |
| 35 to 45 min | Groups, photos, encryption and failures |

**The most important sentence:** "I save the message before I confirm it."

## Spring Boot connection

This is the heart of a chat server, made shorter for learning:

```java
@Component
public class ChatHandler extends TextWebSocketHandler {

    private final Map<Long, WebSocketSession> connections = new ConcurrentHashMap<>();
    private final MessageStore store;
    private final OnlineUsers online;       // our class around Redis
    private final Deliverer deliverer;      // passes messages to other servers
    private final ObjectMapper json;

    public ChatHandler(MessageStore store, OnlineUsers online,
                       Deliverer deliverer, ObjectMapper json) {
        this.store = store;
        this.online = online;
        this.deliverer = deliverer;
        this.json = json;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        long userId = userId(session);
        connections.put(userId,
                new ConcurrentWebSocketSessionDecorator(session, 5_000, 64 * 1024));
        online.connected(userId);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage raw)
            throws Exception {
        SendMessage message = json.readValue(raw.getPayload(), SendMessage.class);
        long senderId = userId(session);

        // 1. Save. The same clientId always gives the same message
        SavedMessage saved = store.saveOnce(senderId, message);

        // 2. Now we may promise that it is safe
        String tick = json.writeValueAsString(
                new SentTick(message.clientId(), saved.messageId()));
        connections.get(senderId).sendMessage(new TextMessage(tick));

        // 3. Try to deliver it. If this fails, catching up repairs it
        deliverer.deliver(saved);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        connections.remove(userId(session));
        online.disconnected(userId(session));
    }

    private long userId(WebSocketSession session) {
        return Long.parseLong(session.getPrincipal().getName());
    }
}
```

- `connections` holds only the connections of **this** server.
- `ConcurrentWebSocketSessionDecorator` is needed because two threads must not write to the same connection at once.
- The user comes from the login, and never from the message. Otherwise people could write in someone else's name.
- `saveOnce` must also check that the sender belongs to this chat.

This version allows one connection for each user. A real app also supports a phone and a laptop at the same time.

## Real-world example

**WhatsApp** says publicly that it uses end-to-end encryption based on the Signal protocol. It has also talked publicly about its use of **Erlang**, a language made for telephone systems, and about holding a very large number of connections on each server.

Our design is an illustration with standard parts, and not a description of WhatsApp's servers. For example, a private chat app can delete messages from the server after they have been delivered, and keep them only on the phones. Then it needs much less storage than we calculated.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| WebSocket | Fast in both directions | Servers that hold connections, more work |
| Save before the tick | No lost messages | A few milliseconds |
| Cassandra | Many writes, easy to grow | No joins, few kinds of questions |
| Order only inside a chat | We can split the work | No order between chats, which nobody needs |
| End-to-end encryption | Real privacy | No search on the server |

**For a small app**, use one server, MySQL and WebSockets. This will serve thousands of users.

## Confusion trap

### Mistake 1: "Confirm first, save later"
**Wrong idea:** The tick appears faster.
**Correct idea:** If the server crashes in between, the user believes that the message is safe, but it is gone.

### Mistake 2: "Send each message to all 400 servers"
**Wrong idea:** One of them will have Ravi.
**Correct idea:** 60,000 messages × 400 servers would be 24 million per second. Look up the right server in Redis first.

### Mistake 3: "Sort by the time on the phone"
**Wrong idea:** Every message has a time, so use it.
**Correct idea:** Phone clocks are often wrong. Let the server decide the order.

## Interview tip

**Question:** "How do you make sure that a message is not lost and not shown twice?"

**A strong answer:**

> The server saves the message before it sends the first tick. So a tick always means that it is safe. The phone gives every message its own ID. If it gets no tick, it sends the message again with the same ID, and the server recognises it. Delivery to the other person is only an attempt. After each new connection, the app asks for everything after the last message it has. So nothing is missing, even if a server crashed or the phone was off.

**Follow-up questions:**

- "How do you find the right server?" Redis knows which server each user is connected to. The entry expires if heartbeats stop.
- "Why not MySQL for messages?" 60,000 writes per second is too much for one primary. You could shard MySQL by chat, but Cassandra has this built in.
- "How do you delete a message for everyone?" Send a special message, "88123 was deleted". Each phone then hides it.

## Key takeaways

1. Phones keep a **WebSocket** open to one of many chat servers.
2. **Redis** knows which server each person is connected to.
3. **Save first**, and only then send the first tick.
4. An ID from the phone prevents **duplicates**.
5. Delivery is an attempt. **Catching up** after each connection repairs everything.
6. Keep the order inside each chat, decided by the server.
7. Save a group message **once**, and let workers deliver it.
8. Photos go through object storage, and only the link goes through the chat.

## Quick check

### What does the first tick promise?
The server has saved the message, so it will not get lost.

### Asha is on server 1 and Ravi on server 14. How does server 1 find him?
It looks in Redis, where each user's current server is stored.

### Ravi's phone was off for two days. How does he get his messages?
His app sends the ID of the last message it has. The server sends everything after it.

### Why does the phone create an ID for each message?
If it sends a message again, the server recognises the ID and does not save it twice.

### How often is a message to a group of 200 people saved?
Once. All members read it from the same chat.

### Why should photos not go through the WebSocket?
Large files would block the small messages behind them.

## Next

**Instagram Feed.** In a chat, one message goes to a few people. Next, you will design a system in which one photo must appear for 50 million followers.
