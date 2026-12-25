## What and why

In the last lesson, an alert told us that checkout is slow: p99 is 850 ms, and it used to be 200 ms. But checkout uses the gateway, orders, stock, payments, a fraud check and three databases. **Who is slow?**

You could search the logs and calculate the times by hand. With seven services, that takes a long time, and it is easy to make mistakes.

> **In one minute:** Tracing records the journey of one request. For every step, it saves the start time and the end time. You see all steps in one picture, and the slow one is easy to spot.

Think of a parcel again. Logs are the notes that each station writes. A trace is the full timeline: 2 hours in Mumbai, 30 minutes in the van, and **three days** in one warehouse. Now you know where to ask.

## Traces and spans

Only two words are new:

| Word | Meaning |
| :--- | :--- |
| **Trace** | The whole journey of one request |
| **Span** | One step in that journey, with a start and an end |

Spans can be inside other spans. The span "call payments" contains the span "fraud check", which contains the span "database query".

Here is our slow checkout:

| Step | Starts at | Takes |
| :--- | :--- | :--- |
| Gateway | 0 ms | 850 ms |
| → Order service | 10 ms | 830 ms |
| → → Reserve stock | 20 ms | 40 ms |
| → → Payment service | 70 ms | 760 ms |
| → → → Fraud check | 80 ms | 740 ms |
| → → → → Database query | 90 ms | **720 ms** |

Tools draw this as bars under each other. It is called a **waterfall**, because the bars go down like steps.

Read it from the top and follow the longest bar. The gateway is long because orders are long. Orders are long because payments are long. At the bottom, we find the reason: **one database query takes 720 ms.** Everything else is only waiting for it.

A look at that query shows a missing index. You know how to fix that from Stage 1.

## How do services know they belong together?

The services run on different machines. How does the payment service know that its work belongs to **this** checkout?

It is the same trick as the request ID in the Logging lesson. Each call carries a header with two numbers: the **trace ID** and the ID of the span that made the call.

```mermaid
sequenceDiagram
    participant G as Gateway
    participant O as Orders
    participant P as Payments
    participant T as Trace store
    Note over G: New trace 7f9a, span 1
    G->>O: Trace 7f9a, parent is span 1
    Note over O: Span 2
    O->>P: Trace 7f9a, parent is span 2
    Note over P: Span 3
    G->>T: Span 1
    O->>T: Span 2
    P->>T: Span 3
```

1. The first service creates the trace ID.
2. Each service creates its own span and remembers its parent.
3. Each service sends its spans to a central store, in the background.
4. The store puts them together, like pieces of a puzzle.

Passing on these numbers is called **context propagation**. The standard header is named `traceparent`. Because it is a standard, services in Java, Python and Go can all take part.

**What breaks if one service forgets the header?** The trace ends there. The next service begins a new one, and the puzzle has a hole.

## Three tools, three questions

Now you know all three ways to look into a system:

| Tool | Question | Example |
| :--- | :--- | :--- |
| **Metrics** | Is something wrong? | Checkout is slow for 1% of users |
| **Traces** | Where? | In the query of the fraud check |
| **Logs** | Why? | "Full table scan on fraud_rules" |

```mermaid
flowchart TD
    A["Metric: p99 is too high"] --> B["Trace: look at a slow request"]
    B --> C["The fraud query takes 720 ms"]
    C --> D["Logs with the same trace ID"]
    D --> E["The reason: a missing index"]
```

They work best together. If each log line contains the trace ID, you can jump from a trace to its logs with one click.

Together, they are called **observability**: being able to understand what happens inside a system by looking from the outside.

## Do we save every request?

Suppose 5,000 requests arrive per second, and each creates 20 spans. That is **100,000 spans per second**. Storing all of them is expensive, and most look the same: everything was fine.

So we keep only some. This is called **sampling**.

### Decide at the start

At the gateway, a dice decides: "Keep 10%, forget the rest."

- **Good:** easy and cheap.
- **Bad:** the one request that failed is probably not among the 10%.

This is called **head-based sampling**, because you decide at the head of the journey.

### Decide at the end

Keep all spans for a few seconds. When the request is finished, decide: "Was it slow, or did it fail? Then keep it."

- **Good:** you have all the interesting ones.
- **Bad:** you need an extra program with a lot of memory, which collects all spans first.

This is called **tail-based sampling**.

```mermaid
flowchart TD
    A["A request is finished"] --> B{"Was there an error?"}
    B -->|"Yes"| K["Keep it"]
    B -->|"No"| C{"Was it slow?"}
    C -->|"Yes"| K
    C -->|"No"| D["Keep only 1 of 100"]
```

Start with the first way. Change to the second when you often miss the traces that you need.

## Spring Boot connection

Two names appear everywhere:

- **OpenTelemetry** is a common standard for creating and sending traces.
- **Micrometer Tracing** is Spring's way of using it.

Add these libraries: `spring-boot-starter-actuator`, `micrometer-tracing-bridge-otel` and `opentelemetry-exporter-otlp`. Then:

```yaml
management:
  tracing:
    sampling:
      probability: 0.1
  otlp:
    tracing:
      endpoint: http://localhost:4318/v1/traces

spring:
  kafka:
    template:
      observation-enabled: true
    listener:
      observation-enabled: true
```

- `probability: 0.1` keeps 10%, which is also the default. On your laptop, set it to `1.0`. Otherwise you will wonder why most requests are missing.
- `endpoint` is where the spans go. This example is for Spring Boot 3. In other versions, the name of this setting may differ.
- The two Kafka settings make sure that traces continue through messages. They are off by default.

Spring now creates spans for incoming and outgoing HTTP calls. It also adds the trace ID to your log lines.

### The most common mistake

```java
// WRONG: this client knows nothing about tracing
RestClient client = RestClient.create("http://payment-service:8080");
```

```java
// RIGHT: use the builder that Spring gives you
@Bean
RestClient paymentClient(RestClient.Builder builder) {
    return builder.baseUrl("http://payment-service:8080").build();
}
```

The builder from Spring already adds the header to every call. If you create a client yourself, the trace stops there.

### Your own spans

To see how long one part of your own code takes:

```java
@Service
public class FraudService {

    private final ObservationRegistry registry;

    public FraudService(ObservationRegistry registry) {
        this.registry = registry;
    }

    public int score(Order order) {
        return Observation.createNotStarted("fraud.score", registry)
                .observe(() -> calculateScore(order));
    }

    private int calculateScore(Order order) {
        return 0;   // your rules go here
    }
}
```

`observe` starts a span, runs your code and ends the span. Use it for important steps only, not for every small method.

### Looking at traces

**Jaeger**, **Zipkin** and **Grafana Tempo** are free programs that store and show traces. For learning, Jaeger is a good choice, because it runs in a single Docker container.

## Real-world example

Google published a paper about its own tracing system, called **Dapper**, in 2010. Many later tools were inspired by it, including Zipkin, which came from Twitter.

A trace often shows surprises that nobody was looking for. Here are three illustrative ones:

- **The staircase:** three calls run one after another, although none of them needs the others. Run them at the same time.
- **The comb:** 50 tiny database queries in a row. That is the N+1 problem from Stage 1.
- **The gap:** nothing happens for 300 ms between two spans. Maybe the app was waiting for a free database connection.

After some practice, you recognise these shapes at once.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Shows where the time goes | More data to store |
| Works across many services | Every service must pass on the header |
| Finds problems nobody expected | Little use with only one small service |

**When do you need it?** As soon as a request goes through three or more services.

**When not?** With one app and one database, good logs and metrics are enough.

## Confusion trap

### Mistake 1: "We have logs, so we do not need traces"
**Wrong idea:** All three do the same thing.
**Correct idea:** Logs say what happened. Traces show how long each step took and which step called which.

### Mistake 2: "I added the library, so everything is traced"
**Wrong idea:** It works automatically everywhere.
**Correct idea:** It stops where the header is not passed on. Check clients that you created yourself, Kafka and other threads.

### Mistake 3: "The longest span is the guilty one"
**Wrong idea:** The gateway takes 850 ms, so the gateway is slow.
**Correct idea:** It is mostly waiting for others. Go down to the deepest long span, where the time is really used.

## Interview tip

**Question:** "A request passes through eight services and is slow. How do you find the reason?"

**A strong answer:**

> I would use distributed tracing. Each request gets a trace ID at the gateway. It travels in the traceparent header, and each service records spans with start and end times. In the waterfall, I follow the longest bar down to the step that really uses the time, for example a slow query. Then I open the logs with the same trace ID to see why. To limit costs, I would sample, but keep all slow and failed requests with tail-based sampling.

**Follow-up questions:**

- "What is the difference between a trace and a span?" A trace is the whole journey. A span is one step.
- "How do traces work with Kafka?" The trace ID goes into the message headers.
- "Why not keep everything?" It costs a lot, and most traces show nothing new.

## Key takeaways

1. A **trace** is the journey of one request. A **span** is one step.
2. The **waterfall** shows where the time goes.
3. The `traceparent` header connects the services. If one forgets it, the trace breaks.
4. **Metrics** say that something is wrong, **traces** say where, and **logs** say why.
5. **Head-based** sampling decides at the start and is cheap.
6. **Tail-based** sampling decides at the end and keeps errors and slow requests.
7. In Spring Boot, use the `RestClient.Builder` that Spring gives you.
8. Look for the deepest long span, not the longest one.

## Quick check

### What is a span?
One step of a request, with a start time and an end time.

### The gateway takes 850 ms and the query inside it takes 720 ms. What should you fix?
The query. The gateway is mostly waiting for it.

### How does a service know which trace it belongs to?
The caller sends the trace ID in a header, usually `traceparent`.

### You keep a random 10% of all traces. What is the disadvantage?
The one failed request that you need is probably not among them.

### Your trace stops at the order service, although it calls payments. What may be wrong?
The HTTP client may have been created by hand, without Spring's builder. Then the header is not sent.

## Next

**Security at Scale.** You can now see everything that happens in your system. Next, you will learn how to make sure that only the right people can do things in it.
