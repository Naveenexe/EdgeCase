## What and why

In the last lesson, we made one message safe to handle twice. Our order and wallet changes were in **one** database, so one transaction could protect them.

Now imagine that three teams have three services, each with its own database:

1. The **order** service saves the order.
2. The **payment** service charges ₹500.
3. The **stock** service takes one phone from the shelf.

Steps 1 and 2 work. Then step 3 fails, because the last phone has just been sold. The customer has paid for a phone that does not exist.

With one database, `@Transactional` would undo everything. But one normal transaction **cannot** cover three separate databases.

> **In one minute:** When work is spread over several databases, you cannot undo it all with one rollback. Instead, you do the steps one by one. If one fails, you run new steps that cancel the earlier ones. This is called a saga.

## First idea: ask everyone before saving

There is a classic method called **two-phase commit**, or **2PC**. A coordinator is in charge.

Think of a wedding. First, the official asks both people, "Do you agree?" Only if both say yes are they married.

- **Phase 1, prepare:** the coordinator asks each database, "Can you save this?" Each one locks its rows and answers yes or no.
- **Phase 2, commit:** if all said yes, the coordinator tells everyone to save. If anyone said no, everyone cancels.

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant O as Order DB
    participant P as Payment DB
    C->>O: Can you save this?
    O-->>C: Yes (rows are locked)
    C->>P: Can you save this?
    P-->>C: Yes (rows are locked)
    Note over C: Crash here?
    Note over O,P: Both keep waiting, rows still locked
```

It keeps data correct, but it has real problems between services:

- **Waiting:** if the coordinator crashes after everyone said yes, the databases must wait with their rows locked. Nobody else can use those rows.
- **Slow:** everyone waits for the slowest one.
- **Not always possible:** a payment company will not let you lock its database.

So most systems with many services use something else.

## The saga: small steps that can be cancelled

A **saga** splits the work into small steps. Each step is a normal transaction in one database. For each step, you also write a step that cancels it.

Think of planning a trip. You book a flight, then a hotel. If there is no hotel, you do not go back in time. You **cancel** the flight and get a refund.

| Step | What it does | How to cancel it |
| :--- | :--- | :--- |
| 1. Order | Create it as `PENDING` | Set it to `CANCELLED` |
| 2. Payment | Charge ₹500 | Refund ₹500 |
| 3. Stock | Reserve one phone | Put it back |

The cancelling steps are called **compensating actions**.

If all steps work, the order becomes `CONFIRMED`. If step 3 fails, we cancel step 2, then step 1:

```mermaid
flowchart TD
    A["1. Create order: PENDING"] --> B["2. Charge 500"]
    B --> C{"3. Is there stock?"}
    C -->|"Yes"| D["Order: CONFIRMED"]
    C -->|"No"| E["Refund 500"]
    E --> F["Order: CANCELLED"]
```

### A refund is not a rollback

This difference matters.

- A **rollback** makes it look as if nothing ever happened.
- A **compensating action** is a **new** action. The bank statement shows two lines: minus ₹500, then plus ₹500.

Some things cannot be undone at all, such as a sent email. So put those steps **last**.

### Other people can see the middle

In one database, nobody sees half-finished work. In a saga, they do. For a few seconds, the money is taken, but the order is not confirmed.

That is why we use a clear status, such as `PENDING`. The app can say, "We are confirming your order", which is honest.

## Who tells each service what to do?

There are two styles.

### Choreography: everyone listens

There is no boss. Each service reacts to messages, like dancers who follow each other.

1. Order service: "Order created."
2. Payment service hears that, charges, and says, "Payment done."
3. Stock service hears that, and reserves the phone.

- **Good:** nothing extra to build. Fine for 2 or 3 steps.
- **Bad:** with 8 steps, nobody can see the whole picture any more.

### Orchestration: one conductor

One program, the **orchestrator**, knows all the steps. It tells each service what to do, and what to cancel if something fails.

- **Good:** the whole process is in one place. Easy to follow and fix.
- **Bad:** one more thing to build and keep running.

| Your process | Choose |
| :--- | :--- |
| 2 or 3 easy steps | Choreography |
| Many steps, or complicated cancelling | Orchestration |

## The hidden gap: saving and sending

Look at this code. It has a bug that is easy to miss:

```java
orderRepository.save(order);          // 1. Save in MySQL
kafkaTemplate.send("orders", event);  // 2. Tell the others
```

What if the server crashes between the two lines? The order is saved, but no other service ever hears about it. It stays `PENDING` forever.

Changing the order does not help. If you send first, and then saving fails, the others work on an order that does not exist.

This is called the **dual-write problem**: two systems, and no transaction that covers both.

### The fix: the outbox

Write the message into a table in the **same** database, in the **same** transaction as the order. This table is called the **outbox**, like the tray on a desk for letters that must be posted.

```mermaid
flowchart TD
    A["One transaction"] --> B["Save the order"]
    A --> C["Save the message in the outbox"]
    C --> D["A small job reads the outbox"]
    D --> E["Send it to Kafka"]
    E --> F["Mark it as sent"]
```

Now either both are saved, or neither is. If Kafka is down, the message waits in the table.

**Can a message be sent twice?** Yes, if the job crashes after sending but before marking it. This is fine, because your consumers ignore duplicates, as you learned in the last lesson.

## Spring Boot connection

Saving the order and the message together:

```java
@Service
public class CheckoutService {

    private final OrderRepository orders;
    private final OutboxRepository outbox;
    private final ObjectMapper json;

    public CheckoutService(OrderRepository orders, OutboxRepository outbox,
                           ObjectMapper json) {
        this.orders = orders;
        this.outbox = outbox;
        this.json = json;
    }

    @Transactional
    public Long placeOrder(OrderRequest request) throws JsonProcessingException {
        Order order = orders.save(new Order(request.userId(), OrderStatus.PENDING));

        String body = json.writeValueAsString(
                new OrderCreated(order.getId(), request.amount()));
        outbox.save(new OutboxMessage("orders", order.getId().toString(), body));

        return order.getId();
    }
}
```

`@Transactional` covers both tables, because they are in the same database.

The small job that sends the messages:

```java
@Component
public class OutboxSender {

    private final OutboxRepository outbox;
    private final KafkaTemplate<String, String> kafka;

    public OutboxSender(OutboxRepository outbox, KafkaTemplate<String, String> kafka) {
        this.outbox = outbox;
        this.kafka = kafka;
    }

    @Scheduled(fixedDelay = 500)
    @Transactional
    public void sendWaiting() {
        for (OutboxMessage message : outbox.lockNextUnsent(50)) {
            kafka.send(message.getTopic(), message.getKey(), message.getBody()).join();
            message.markSent();
        }
    }
}
```

- `lockNextUnsent` is our own query. It locks up to 50 rows, so two servers do not take the same ones. In MySQL 8, `FOR UPDATE SKIP LOCKED` does this.
- `join()` waits until Kafka confirms the message. Only then do we mark it as sent.
- Turn on `@EnableScheduling` for `@Scheduled` to work.

Larger systems often use a tool called **Debezium** instead. It reads the database's change log and sends new outbox rows to Kafka.

## Real-world example

Think of a travel website. This is an illustrative design. A customer books a flight for ₹12,000, a hotel and a taxi.

1. The flight is booked. ₹12,000 is paid.
2. The hotel answers, "No rooms available."
3. The orchestrator cancels the flight and asks for a refund.
4. The customer sees, "Your trip could not be booked. Your money will be returned."

**What if the refund itself fails?** It must be tried again until it works. If it still fails after many tries, a person must look at it. A saga needs this plan, because a forgotten refund makes customers very angry.

## Trade-offs

| | One database | 2PC | Saga |
| :--- | :--- | :--- | :--- |
| Can undo everything | Yes | Yes | Only with new cancelling steps |
| Others see half-finished work | No | Mostly no | Yes |
| Speed | Fast | Slow | Good |
| If one part is down | The request fails | Everybody waits | Steps continue later |
| Code to write | Little | Medium | A lot |

**The best advice:** avoid the problem if you can. If the order and the stock always change together, maybe they belong in **one** service with **one** database.

## Confusion trap

### Mistake 1: "A refund is the same as a rollback"
**Wrong idea:** The database undoes the payment for me.
**Correct idea:** A refund is a new action that you must write yourself. Both the payment and the refund stay in the history.

### Mistake 2: "Nobody sees the steps in the middle"
**Wrong idea:** A saga hides unfinished work, like a normal transaction.
**Correct idea:** Others can see it. Use a status such as `PENDING`, and show it honestly.

### Mistake 3: "`kafkaTemplate.send` inside `@Transactional` is safe"
**Wrong idea:** The annotation covers Kafka too.
**Correct idea:** By default, it covers only the database. The message may go out even if the database rolls back. Use an outbox.

## Interview tip

**Question:** "An order touches three services. How do you keep them in agreement?"

**A strong answer:**

> One database transaction cannot cover three services, and two-phase commit would lock rows and make everyone wait. I would use a saga. Each service does its own small transaction, and each step has a cancelling action, such as a refund. The order stays PENDING until everything has worked. I would use an outbox, so that saving the order and publishing the event cannot get out of step. Every step and every cancelling action must be safe to repeat.

**Follow-up questions:**

- "Choreography or orchestration?" Choreography for a few easy steps, orchestration for longer processes.
- "What if the cancelling step fails?" Try again with waiting time in between. After many failures, alert a person.
- "What is the outbox for?" It closes the gap between saving to the database and sending a message.

## Key takeaways

1. One normal transaction covers **one** database only.
2. **2PC** asks everyone first. It is safe, but it locks rows and can get stuck.
3. A **saga** is a chain of small transactions with cancelling steps.
4. A **compensating action** is a new action, not a rollback.
5. Others can see unfinished work, so use a status such as `PENDING`.
6. **Choreography** has no boss. **Orchestration** has one conductor.
7. The **outbox** saves the message together with the data, in one transaction.
8. Every step must be safe to repeat.

## Quick check

### Why can `@Transactional` not cover three services?
Each service has its own database. A normal transaction works inside one database only.

### In 2PC, what happens if the coordinator crashes after everyone said yes?
The databases must wait with their rows locked, because they do not know whether to save or cancel.

### The payment worked, but there is no stock. What does the saga do?
It refunds the payment and sets the order to CANCELLED.

### Why should sending the confirmation email be the last step?
An email cannot be taken back. Send it only when nothing else can fail.

### What is the dual-write problem?
You write to a database and to a message broker. A crash between the two leaves them out of step.

### How does the outbox fix it?
The message is saved in the same database and the same transaction as the data. A job sends it later.

## Next

**Leader Election and Consensus.** Our outbox job runs on several servers, but sometimes only one server should do a job. Next, you will learn how a group of servers agrees on who is in charge.
