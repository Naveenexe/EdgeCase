## What and why

In Stage 1, we built a system that answers requests quickly. But some work is slow, and the user does not need to wait for it.

Look at what happens when someone places an order:

| Step | Time |
| :--- | :--- |
| Save the order | 20 ms |
| Send a confirmation email | 800 ms |
| Update the sales report | 300 ms |
| **The user waits** | **1,120 ms** |

The user only cares about the first line. It gets worse: if the email company has a problem, the whole order fails. The customer could not buy a phone because an **email** could not be sent.

> **In one minute:** A message queue is a waiting line for work. Your app writes a short message, such as "order 42 was created", and replies to the user at once. Other programs read the messages and do the slow work later.

Think of a restaurant. The waiter does not stand in the kitchen until your food is ready. They pin your order on a board and go to the next table. The cooks take orders from the board when they are ready.

## How it works

Three words you need:

| Word | Meaning | In the restaurant |
| :--- | :--- | :--- |
| **Producer** | The program that sends messages | The waiter |
| **Broker** | The server that stores messages | The board |
| **Consumer** | The program that reads and handles them | The cook |

```mermaid
flowchart TD
    U["User places an order"] --> O["Order service"]
    O --> D[("Save the order")]
    O --> B["Broker: order 42 created"]
    B --> E["Email service"]
    B --> R["Report service"]
    B --> S["Stock service"]
```

The user now waits about 25 ms: 20 ms to save the order and a few more to write the message. Emails and reports happen a moment later.

This is called **asynchronous** work. The producer does not wait for the result.

### Benefit 1: a problem in one place stays there

If the email service is down for ten minutes, orders still work. The messages wait in the broker. When the email service comes back, it continues where it stopped.

### Benefit 2: it absorbs sudden traffic

Suppose a sale begins, and 3,000 orders arrive per second for one minute. Your email service can send only 500 per second.

- Orders created: `3,000 × 60 = 180,000`
- Emails sent in that minute: `500 × 60 = 30,000`
- Still waiting: **150,000**

Nothing is lost. After the rush, the email service needs `150,000 / 500 = 300` seconds, or 5 minutes, to finish, if few new orders arrive. Some emails are a little late, and nobody minds.

The number of waiting messages is called **lag**. If it keeps growing even on a normal day, you need more consumers.

## Inside Kafka

**Apache Kafka** is one of the most popular brokers. It has a few ideas of its own.

### Topics and partitions

A **topic** is a named stream of messages, such as `orders`.

A topic is split into **partitions**. Think of them as several checkout lanes in a supermarket. More lanes means more work at the same time.

```mermaid
flowchart TD
    P["Order service"] --> T["Topic: orders"]
    T --> P0["Partition 0"]
    T --> P1["Partition 1"]
    T --> P2["Partition 2"]
    P0 --> C1["Email worker 1"]
    P1 --> C2["Email worker 2"]
    P2 --> C2
```

### Order is kept only inside one partition

Suppose order 42 is created, paid and then shipped. These three messages must be handled in this order. If they were in different partitions, "shipped" might be read before "paid".

The solution is a **key**. Kafka sends all messages with the same key to the same partition. So we use the order ID as the key, and all the messages about order 42 stay in the right order.

Between different orders there is no fixed order, and we do not need one.

### Consumer groups

A **consumer group** is a team that shares the work. Each partition is read by only **one** member of the team.

- With 3 partitions and 2 workers, one worker reads two partitions.
- With 3 partitions and 3 workers, each reads one.
- With 3 partitions and 5 workers, **two have nothing to do**.

Different teams do not disturb each other. The email team and the report team each get every message.

### Offsets

Each message in a partition has a number: 0, 1, 2 and so on. This is its **offset**. A group remembers the last offset it finished, like a bookmark. After a restart, it continues from there.

Kafka does **not** delete a message after it is read. It keeps messages for a set time, such as 7 days. So you can add a new service next week and let it read the old messages.

## When a message fails

Suppose one message contains a broken email address. The consumer fails and tries again, and again, forever. Behind it, thousands of good messages wait. This is called a **poison message**.

The solution is to give up after a few tries, and move the bad message to a separate place:

```mermaid
flowchart TD
    A["Read a message"] --> B{"Did it work?"}
    B -->|"Yes"| C["Go to the next one"]
    B -->|"No"| D{"Tried 3 times?"}
    D -->|"No"| W["Wait a little"] --> B
    D -->|"Yes"| E["Move it to the dead-letter topic"]
    E --> C
```

That separate place is called a **dead-letter topic** or **dead-letter queue**. A person can look at it later. Set an alert on it, or nobody will notice.

## Kafka or RabbitMQ?

**RabbitMQ** is another popular broker. The two work differently:

| | Kafka | RabbitMQ |
| :--- | :--- | :--- |
| Compare it to | A diary that many people can read | A to-do list. Finished items are removed |
| After reading | The message stays for some time | The message is normally deleted |
| Can you read old messages again? | Yes | Not with a normal queue |
| Best for | Streams of events for many services | Jobs that one worker should do |
| Strong point | Very high volume | Flexible rules for sending messages |

For "tell many services that an order was created", choose Kafka. For "resize this image once", RabbitMQ is often simpler.

## Spring Boot connection

Add `spring-kafka`, then set it up:

```properties
spring.kafka.bootstrap-servers=localhost:9092
spring.kafka.producer.acks=all
spring.kafka.producer.value-serializer=org.springframework.kafka.support.serializer.JsonSerializer

spring.kafka.consumer.group-id=email-workers
spring.kafka.consumer.auto-offset-reset=earliest
spring.kafka.consumer.value-deserializer=org.springframework.kafka.support.serializer.JsonDeserializer
spring.kafka.consumer.properties.spring.json.trusted.packages=com.myshop.events
```

- `acks=all` means a message counts as sent only when the up-to-date copies in Kafka have it too.
- `group-id` is the name of the team.
- The `serializer` settings turn Java objects into JSON and back.

The producer:

```java
@Service
public class OrderEventPublisher {

    private final KafkaTemplate<String, OrderCreated> kafka;

    public OrderEventPublisher(KafkaTemplate<String, OrderCreated> kafka) {
        this.kafka = kafka;
    }

    public void publish(OrderCreated event) {
        // The key keeps all messages of one order in the same partition
        kafka.send("orders", String.valueOf(event.orderId()), event);
    }
}
```

The consumer:

```java
@Component
public class EmailListener {

    private final EmailService emailService;

    public EmailListener(EmailService emailService) {
        this.emailService = emailService;
    }

    @RetryableTopic(attempts = "3")
    @KafkaListener(topics = "orders", groupId = "email-workers")
    public void onOrderCreated(OrderCreated event) {
        emailService.sendReceipt(event.orderId(), event.email());
    }

    @DltHandler
    public void onFailure(OrderCreated event) {
        // All 3 attempts failed. Save it and alert someone.
    }
}
```

- `@KafkaListener` runs the method for each new message.
- `@RetryableTopic` tries 3 times in total, then sends the message to a dead-letter topic.
- Retried messages move to a separate topic, so they can be handled later than newer ones. Do not use this where strict order matters.

## Real-world example

Kafka was created at **LinkedIn**. The company has explained publicly that it needed one reliable way to move large streams of user activity, such as page views, to many different systems.

An illustrative online shop could use one `orders` topic like this:

- The **email** service sends a receipt.
- The **stock** service reduces the stock.
- The **report** service counts sales.
- Next month, a new **rewards** service starts reading the same topic. The order service does not change at all.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| The user gets a fast answer | The result is not ready immediately |
| One broken service does not stop the others | One more system to run |
| Sudden traffic is absorbed | The same message can arrive twice |
| New services can join easily | Problems are harder to trace |

**When to use it:** slow work that can happen later, or news that several services need.

**When not to:** when the user needs the answer now. "Is this password correct?" cannot wait in a queue.

For a small app, start with `@Async` or a simple jobs table in your database.

## Confusion trap

### Mistake 1: "Add more consumers to go faster"
**Wrong idea:** 10 workers are always faster than 3.
**Correct idea:** In one group, each partition has only one reader. With 3 partitions, workers 4 to 10 do nothing.

### Mistake 2: "Kafka keeps everything in order"
**Wrong idea:** Messages are always read in the order they were sent.
**Correct idea:** Only inside one partition. Use a key to keep related messages together.

### Mistake 3: "Each message arrives exactly once"
**Wrong idea:** The queue takes care of duplicates.
**Correct idea:** A message can arrive twice, for example after a crash. Your consumer must handle that. You will learn how in a later lesson of this stage.

## Interview tip

**Question:** "Placing an order is slow because we also send an email. How do you fix it?"

**A strong answer:**

> The user does not need to wait for the email. I would save the order, publish an "order created" message to Kafka and reply at once. An email service reads the message and sends the email. If it is down, the messages wait. I would use the order ID as the key, so all events for one order stay in order. After a few failed tries, a message goes to a dead-letter topic. Since a message can arrive twice, I would make the consumer safe to repeat.

**Follow-up questions:**

- "What if the app crashes after saving the order, but before sending the message?" That is a real risk. The outbox pattern fixes it, and you will meet it in the Distributed Transactions lesson.
- "What is consumer lag?" The number of messages that are still waiting.
- "Kafka or RabbitMQ?" Kafka for streams that many services read. RabbitMQ for simple jobs.

## Key takeaways

1. A **message queue** lets you do slow work later, so the user gets a fast answer.
2. A **producer** sends, the **broker** stores and a **consumer** handles messages.
3. Queues absorb sudden traffic and keep a failure in one place.
4. Kafka splits a **topic** into **partitions**. Order is kept only inside one partition.
5. Use a **key**, such as the order ID, to keep related messages together.
6. In one group, extra consumers beyond the number of partitions do nothing.
7. Move messages that keep failing to a **dead-letter topic**.
8. A message can arrive twice, so consumers must be safe to repeat.

## Quick check

### Why should the order service not send the email itself?
The user would have to wait for it, and a problem with email would make the order fail.

### 180,000 orders arrive, and 30,000 emails are sent in the same minute. What is the lag?
150,000 messages are still waiting. At 500 per second, they take about 5 more minutes.

### A topic has 4 partitions, and a group has 6 consumers. How many are working?
Four. Each partition has one reader in the group, so two consumers have nothing to do.

### How do you keep all messages about one order in the right order?
Use the order ID as the key. Kafka then puts them all in the same partition.

### What is a dead-letter topic?
A separate place for messages that failed several times, so they do not block the others.

### Does Kafka delete a message after it is read?
No. It keeps it for a set time, so other groups can read it, even later.

## Next

**Distributed Caching and Redis Cluster.** We have many app servers and a queue, but still one Redis. What happens when it runs out of memory? Next, you will learn how to spread a cache over several machines.
