## What and why

In the last lesson, we protected our system from failing services. Now a customer writes: "I paid, but I have no order. It happened at 2:14 last night."

What do you do? On your laptop, you would look at the console. But the request went through the gateway, the order service and the payment service. Each has several copies. One of them has been replaced since then, and its log file is gone.

> **In one minute:** Logs are the diary of your app. With many servers, you must collect all diaries in one place. Give every request a unique ID and write it in each line. Then one search shows you the whole story.

Imagine detectives. Without notes, they have nothing. With notes in 20 different notebooks, in 20 different styles, they also have a problem. They need one shared file, with a case number on every page.

## How important is it? Log levels

Every line has a level:

| Level | Meaning | Example |
| :--- | :--- | :--- |
| **ERROR** | Something failed. A person should look | The order could not be saved |
| **WARN** | Strange, but we continued | The payment worked on the second try |
| **INFO** | An important normal step | Order 42 was created |
| **DEBUG** | Details for finding bugs | The exact values in a calculation |

In production, you normally use INFO. That means INFO, WARN and ERROR are written, and DEBUG is not.

```mermaid
flowchart TD
    A{"Did something fail?"} -->|"No"| B{"Is it an important step?"}
    B -->|"Yes"| I["INFO"]
    B -->|"No"| D["DEBUG"]
    A -->|"Yes"| C{"Could we continue anyway?"}
    C -->|"Yes"| W["WARN"]
    C -->|"No, a person must look"| E["ERROR"]
```

**A useful question before you write ERROR:** "Should somebody do something about this?" If a user types a wrong password, that is not an ERROR. If everything is an ERROR, nobody reads them any more.

## Text or JSON?

Here is a normal line of text:

`2026-05-01 02:14:07 INFO Order 42 created for user 7`

A person can read it. But a computer cannot easily answer, "Show me all lines about order 42." Another developer may write `order=42` or `Order #42`.

Here is the same line as JSON:

```json
{
  "time": "2026-05-01T02:14:07Z",
  "level": "INFO",
  "service": "order-service",
  "requestId": "req-9f2a",
  "message": "Order created",
  "orderId": 42,
  "userId": 7
}
```

Now every fact has a name, and you can search for `orderId = 42`. These are called **structured logs**.

## One ID for the whole journey

This is the most useful idea of the lesson.

1. The gateway creates an ID for each request, such as `req-9f2a`.
2. It sends the ID along in a header, `X-Request-Id`.
3. Every service writes the ID into **every** log line.
4. Every service passes it on when it calls the next one.

```mermaid
sequenceDiagram
    participant G as Gateway
    participant O as Order service
    participant P as Payment service
    Note over G: New ID: req-9f2a
    G->>O: Create an order (req-9f2a)
    Note over O: Log: order created, req-9f2a
    O->>P: Charge 500 (req-9f2a)
    Note over P: Log: card refused, req-9f2a
    P-->>O: Refused
    O-->>G: Payment failed
```

This is called a **correlation ID**. Think of the number on a parcel. Every station scans the same number, so you can see the whole journey.

Now our customer's problem is easy to solve. Search for `req-9f2a`, and you get:

| Time | Service | Message |
| :--- | :--- | :--- |
| 02:14:07.100 | gateway | Request received |
| 02:14:07.130 | order-service | Order 42 created |
| 02:14:07.150 | payment-service | Charging 500 |
| 02:14:10.150 | order-service | Payment timed out |
| 02:14:11.900 | payment-service | Charged successfully |

The story is clear. The payment took almost 5 seconds, but the order service gave up after 3. So the money was taken, and the order was cancelled. Without the ID, finding this could take hours.

**Messages in Kafka need the ID too.** Put it into the message's headers. Otherwise the trail ends there.

## Collecting everything in one place

Your app should not send logs over the network itself. If the log server were slow, your app would become slow too. There is a simpler way:

```mermaid
flowchart TD
    A["App prints JSON to the console"] --> B["Small collector on the same machine"]
    B --> C[("Log store")]
    C --> D["You search here"]
```

1. The app only prints to the console. That is fast.
2. A small helper program on each machine picks up the lines. **Fluent Bit** is a popular one.
3. It sends them to a central store.
4. You search there in a web page.

Two popular choices for the store:

| Tools | Good | Bad |
| :--- | :--- | :--- |
| **Elasticsearch and Kibana** | Very powerful search | Needs a lot of memory and disk |
| **Loki and Grafana** | Cheaper to store | Slower for free text searches |

### Logs cost money

Suppose 1,000 requests arrive per second, and each writes 5 lines of 500 bytes:

`1,000 × 5 × 500 bytes = 2.5 MB per second`, which is about **216 GB per day**.

So decide how long you keep them, for example 14 or 30 days. And do not write a line for every tiny step.

## What must never be in a log

Many people can read logs. They are copied to other systems and stay there for weeks. So never write:

- Passwords
- Tokens and API keys
- Card numbers
- Health data or ID numbers

This often happens by accident. A developer writes `log.info("Request: {}", request)`, and the login request contains the password.

**Good habits:** log IDs instead of whole objects. For an object with secrets, write your own `toString()` that leaves them out.

## Spring Boot connection

Newer versions of Spring Boot, from 3.4 on, can write JSON with one setting:

```properties
logging.structured.format.console=ecs
logging.level.root=INFO
```

`ecs` is a common format for the names of the fields. For older versions, use the library `logstash-logback-encoder`.

To put the ID into every line, use the **MDC**. This is a small storage space that belongs to the current thread. Everything in it is added to each log line automatically:

```java
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {

    private static final String HEADER = "X-Request-Id";

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain chain)
            throws ServletException, IOException {
        String id = request.getHeader(HEADER);
        if (id == null || !id.matches("[A-Za-z0-9-]{1,64}")) {
            id = UUID.randomUUID().toString();
        }

        MDC.put("requestId", id);
        response.setHeader(HEADER, id);
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.remove("requestId");
        }
    }
}
```

- We use the ID from the gateway, or create one.
- `matches` accepts only short, normal IDs. Otherwise somebody could send strange text that ends up in our logs.
- `finally` is important. Tomcat uses its threads again. Without this line, the next user's logs could have the wrong ID.

Now write logs like this:

```java
log.atInfo()
   .setMessage("Order created")
   .addKeyValue("orderId", order.getId())
   .addKeyValue("userId", order.getUserId())
   .log();
```

`orderId` and `userId` become separate fields in the JSON.

**A common surprise:** the MDC belongs to one thread. In an `@Async` method, another thread does the work, and the ID is missing. You must copy it with a `TaskDecorator`.

## Real-world example

Here is an illustrative morning in a support team:

1. A customer reports a problem and sends a screenshot. The error page shows, "Something went wrong. Code: req-9f2a".
2. The support person pastes the code into the search field.
3. Eleven lines from four services appear, sorted by time.
4. One of them says, "Card refused: expired".
5. The customer gets a clear answer within a minute.

Showing the ID on the error page is a small trick that saves a lot of time. It also tells an attacker nothing.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| You can see exactly what happened | Storing and searching costs money |
| One search for all services | Too many lines hide the important ones |
| Survives when servers are replaced | Can leak private data if you are careless |

**What logs are bad at:** "How many requests failed in the last hour, compared with last week?" You could count lines, but it is slow and expensive. Metrics are better for that, and they are the next lesson.

## Confusion trap

### Mistake 1: "Log more, to be safe"
**Wrong idea:** You can never have too many logs.
**Correct idea:** They cost money and hide what matters. Write down important steps and problems.

### Mistake 2: "Use DEBUG in production, so we never miss anything"
**Wrong idea:** Details are always useful.
**Correct idea:** It creates huge amounts of data and may contain private values. Turn it on for one class, for a short time.

### Mistake 3: "Log the whole request when something fails"
**Wrong idea:** It helps with finding the bug.
**Correct idea:** It may contain passwords or card numbers. Log the IDs that you need.

## Interview tip

**Question:** "How do you find out why one customer's request failed in a system with 20 services?"

**A strong answer:**

> Every request gets a correlation ID at the gateway. Each service puts it into its log lines and passes it on, in HTTP headers and in Kafka message headers. The logs are JSON, printed to the console, and a collector sends them to a central store. So I can search for one ID and see the whole journey in order. I would never log passwords, tokens or card numbers, and I would keep logs for a limited time.

**Follow-up questions:**

- "Why does the app not send logs directly?" A slow log server would slow down the app. A separate collector does it in the background.
- "What is the MDC?" A small storage for the current thread. Its values are added to each log line.
- "Logs or metrics?" Metrics tell you that something is wrong. Logs tell you why.

## Key takeaways

1. With many servers, collect all logs in **one place**.
2. Use the right **level**. ERROR means that somebody should act.
3. Write **structured logs** in JSON, so you can search by field.
4. A **correlation ID** connects all the lines of one request.
5. Pass the ID on in HTTP headers and Kafka headers.
6. Print to the console, and let a collector send the lines.
7. Never log passwords, tokens or card numbers.
8. Logs cost money. Decide how long you keep them.

## Quick check

### Why is a log file on each server not enough?
A request goes through several servers, and files are lost when a server is replaced.

### What is a correlation ID?
One ID for the whole journey of a request. Every service writes it into its logs and passes it on.

### A user types a wrong password. Which level fits?
INFO, or perhaps WARN. It is not an ERROR, because nothing is broken.

### Why must you clear the MDC at the end?
Threads are used again. The next request could otherwise have the wrong ID in its logs.

### Why is `log.info("Request: {}", request)` risky?
The request may contain a password, a token or other private data.

## Next

**Monitoring and Alerting.** Logs help you **after** a customer has complained. Next, you will learn how to notice a problem **before** anyone writes to you.
