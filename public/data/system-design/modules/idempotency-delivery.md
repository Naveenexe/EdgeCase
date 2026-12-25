## What and why

In the Message Queues lesson, we said something worrying: **the same message can arrive twice.** If the message is "add ₹100 to this wallet", then twice means ₹200.

Why would that happen? Because of one small gap:

1. The worker reads the message.
2. It adds ₹100 to the wallet.
3. The worker crashes **before** it can say "done".
4. The broker thinks the message was never handled, so it sends it again.

> **In one minute:** Messages can get lost or arrive twice. Losing them is usually worse, so most systems accept duplicates. Your job is to make sure that handling the same message twice has the same result as handling it once.

You already met this idea in the API Design lesson, with payments and lift buttons. Now we use it for messages.

## Three ways to deliver

Think of sending a letter.

| Way | Like this | Result |
| :--- | :--- | :--- |
| **At most once** | Drop it in the postbox and forget it | It may get lost. Never arrives twice |
| **At least once** | If nobody confirms it, send it again | Never lost. May arrive twice |
| **Exactly once** | It arrives one time, always | What everybody wants |

- **At most once** is fine for things like temperature readings every second. Losing one does not matter.
- **At least once** is the usual choice for important work.
- **Exactly once** is not something a network can promise by itself. We get the same **effect** by combining "at least once" with code that ignores duplicates.

### Why can a network not promise it?

You send a message and get no reply. Two things may have happened:

- The message was lost.
- The message arrived, and only the **reply** was lost.

From your side, both look exactly the same. If you send it again, it may arrive twice. If you do not, it may never arrive.

## When should the worker say "done"?

Saying "done" is called an **acknowledgement**, or **ack**. In Kafka, it means saving the offset. There are two possible moments.

### Ack first, then work

1. "Done!"
2. The worker crashes.
3. The work was never done, and nobody will try again. **The message is lost.**

### Work first, then ack

1. Add ₹100 to the wallet.
2. The worker crashes.
3. The broker sends the message again, and another ₹100 is added. **The work is done twice.**

```mermaid
flowchart TD
    A["Crash in the middle"] --> B{"When did you say done?"}
    B -->|"Before the work"| C["The work is lost"]
    B -->|"After the work"| D["The work is done twice"]
    D --> E["We can fix this one"]
```

We cannot repair work that nobody remembers. But we can notice a duplicate. So the rule is: **do the work first, say "done" after it, and handle duplicates.**

## The fix: remember what you have done

Give every message a unique ID. Keep a list of the IDs you have handled. Before doing any work, look at the list.

Think of a guest list at a wedding. When a guest arrives, their name is ticked. If the same name comes again, you know that they are already inside.

The table is very small:

```sql
CREATE TABLE processed_events (
    event_id     VARCHAR(64) PRIMARY KEY,
    processed_at TIMESTAMP NOT NULL
);
```

And the steps are:

1. Start a database transaction.
2. Try to insert the message's ID.
3. **If it is already there**, stop. Nothing more to do.
4. If it is new, add ₹100 to the wallet.
5. Commit the transaction.
6. Tell the broker "done".

```mermaid
sequenceDiagram
    participant K as Kafka
    participant W as Worker
    participant D as MySQL
    K->>W: evt-991: add 100
    W->>D: Save evt-991 and add 100
    Note over W: Crash before saying done
    K->>W: evt-991 again
    W->>D: Save evt-991
    D-->>W: Already there
    W->>K: Done
```

The wallet gets ₹100 only once.

### Both changes must be in one transaction

This is the most important detail. Suppose you save the ID first and add the money later, in a separate step. If the worker crashes in between, the ID is on the list, but the money was never added. The second attempt says "already done". **The money is lost.**

With one transaction, either both changes are saved, or neither is.

This is why keeping the list in **Redis** while the wallet is in **MySQL** is risky. One transaction cannot cover both.

## Some work is safe already

Not every message needs a list. Look at what the message asks for:

| Message | Safe to repeat? | Why |
| :--- | :--- | :--- |
| "Set the status to SHIPPED" | Yes | Doing it twice gives the same result |
| "Delete cart 7" | Yes | It is already gone |
| "Create order ORD-42" | Yes, with a unique rule on the number | The second insert is refused |
| "Add ₹100" | **No** | Twice gives ₹200 |
| "Send an email" | **No** | The customer gets two |

If you can, design messages that set a value instead of changing it. "The balance is now ₹600" is safer than "add ₹100". But then the messages must arrive in the right order.

```mermaid
flowchart TD
    A{"Does doing it twice change the result?"}
    A -->|"No"| B["Nothing more to do"]
    A -->|"Yes"| C{"Is the change in your database?"}
    C -->|"Yes"| D["Save the event ID in the same transaction"]
    C -->|"No, it calls another company"| E["Send them an idempotency key"]
```

### What about calls to other companies?

Your transaction cannot undo an email or a payment at another company. Here you have two options:

- **Payments:** send an idempotency key, so the other company can ignore the second call.
- **Emails:** save "email sent" in your database. A crash at the wrong moment may still cause one duplicate. For a receipt, that is acceptable.

## Spring Boot connection

First, tell Spring to save the offset only when you say so:

```properties
spring.kafka.consumer.enable-auto-commit=false
spring.kafka.listener.ack-mode=manual
```

The service does the work and saves the ID in **one** transaction:

```java
@Service
public class WalletService {

    private final ProcessedEventRepository processed;
    private final WalletRepository wallets;

    public WalletService(ProcessedEventRepository processed, WalletRepository wallets) {
        this.processed = processed;
        this.wallets = wallets;
    }

    @Transactional
    public void addMoneyOnce(MoneyAdded event) {
        int inserted = processed.insertIfNew(event.eventId());
        if (inserted == 0) {
            return;   // We have handled this event before
        }
        wallets.addMoney(event.walletId(), event.amount());
    }
}
```

The repository uses a MySQL command that skips duplicates instead of failing:

```java
@Modifying
@Query(value = "INSERT IGNORE INTO processed_events (event_id, processed_at) "
             + "VALUES (:id, NOW())", nativeQuery = true)
int insertIfNew(@Param("id") String id);
```

It returns 1 if the ID was new, and 0 if it was already there.

The listener says "done" only after the transaction has finished:

```java
@KafkaListener(topics = "wallet-events", groupId = "wallet-workers")
public void onEvent(MoneyAdded event, Acknowledgment ack) {
    walletService.addMoneyOnce(event);
    ack.acknowledge();
}
```

If `addMoneyOnce` fails, `acknowledge` is never called, so the message will be tried again.

**Keep the table small.** Delete old rows after some time, but keep them longer than a message could possibly come back. If Kafka keeps messages for 7 days, keep the IDs for longer than that, for example 14 days.

## Real-world example

**Stripe's** public documentation describes the same idea for its API. The caller sends an `Idempotency-Key`. If the same key arrives again, Stripe returns the first result instead of charging again.

In an illustrative wallet app, all three layers work together:

1. The **phone** sends a key, so that pressing "Pay" twice is safe.
2. The **worker** keeps a list of event IDs, so that a repeated message is safe.
3. The **payment company** gets a key too, so that a repeated call is safe.

Each layer protects one step. If one is missing, duplicates can get in there.

## Trade-offs

| Way | Good | Bad | Use it for |
| :--- | :--- | :--- | :--- |
| At most once | Fast and easy | Can lose messages | Sensor readings, page views |
| At least once | Nothing gets lost | Duplicates | Most work, if repeating is safe |
| At least once, plus a list of IDs | The effect happens once | An extra table and an extra write | Money, stock, points |

**What does it cost?** One extra insert per message, and a table that you must clean up. For money, this is a very good deal.

## Confusion trap

### Mistake 1: "Kafka has an exactly-once setting, so I am safe"
**Wrong idea:** Turn it on, and duplicates are gone.
**Correct idea:** It covers work that reads from Kafka and writes back to Kafka. It does not cover your MySQL table, an email or a payment at another company.

### Mistake 2: "Check the list first, then insert later"
**Wrong idea:** `if (!exists) { doWork(); save(); }` is enough.
**Correct idea:** Two workers can check at the same moment, and both see "not there". Insert first, with a unique rule, and let the database decide.

### Mistake 3: "Say done early, to be faster"
**Wrong idea:** Acknowledging first is a harmless speed-up.
**Correct idea:** If the worker crashes, the work is lost forever.

## Interview tip

**Question:** "A message was handled twice, and the customer got double the money. How do you prevent it?"

**A strong answer:**

> Most queues deliver at least once, so duplicates are normal. I would give every event a unique ID. The consumer inserts that ID into a processed-events table and updates the wallet in the same database transaction. If the ID is already there, it does nothing. I would acknowledge the message only after the transaction commits. So if we crash before that, the message comes again and is either handled properly or recognised as a duplicate.

**Follow-up questions:**

- "Why not keep the IDs in Redis?" It cannot share a transaction with MySQL. A crash in between could lose or repeat the work.
- "Is exactly-once delivery possible?" Not by the network alone. We get the same effect with at-least-once delivery and a consumer that ignores duplicates.
- "How long do you keep the IDs?" Longer than a message could be sent again.

## Key takeaways

1. **At most once** can lose messages. **At least once** can repeat them.
2. A network alone cannot promise exactly once.
3. Do the work first, and **acknowledge** after it.
4. **Idempotent** means that doing it twice gives the same result as doing it once.
5. Save each event's ID in the **same transaction** as the work.
6. Let a unique rule in the database decide. Do not check first and insert later.
7. "Set to SHIPPED" is safe to repeat. "Add ₹100" is not.
8. For calls to other companies, send an idempotency key.

## Quick check

### A worker does its work and crashes before saying "done". What happens?
The broker sends the message again, so the work may be done twice.

### Why is saying "done" before the work dangerous?
If the worker crashes after that, the work is lost, and nobody will try again.

### Which is safe to repeat: "set status to PAID" or "add 50 points"?
"Set status to PAID". Doing it twice changes nothing. Adding points twice gives too many.

### Why must the event ID and the wallet change be in one transaction?
Otherwise a crash between them could record the event without adding the money, or add the money without recording the event.

### Can Kafka's exactly-once setting prevent duplicate emails?
No. It covers only work inside Kafka. An email goes to an outside system.

## Next

**Distributed Transactions and Saga.** We can now handle one message safely. But an order may need changes in three different databases, and any of them can fail. Next, you will learn how to keep them in agreement.
