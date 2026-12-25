## What and why

In the last lesson, the gateway brought requests to the right service. Now the order service has a customer who wants to pay. It must talk to the payment service.

In a monolith, this was one line: `paymentService.charge(order)`. It took almost no time and never got lost.

Now the same call travels over a network. It can be slow, it can get lost, and the other side may be down. So before we write code, we must ask: **does the caller need an answer now?**

> **In one minute:** If you need the answer now, call the other service directly and wait, but only for a short time. If the work can happen later, send a message and continue. Avoid long chains of services that wait for each other.

## Two ways to talk

### Call and wait

This is called **synchronous**. It is like a phone call. You ask, and you hold the phone until you get an answer.

- **Example:** "Is this card valid?" The customer is waiting for the result.
- **Good:** easy to understand. You know the result at once.
- **Bad:** if the other side is slow, you are slow. If it is down, you have a problem.

### Send and continue

This is called **asynchronous**. It is like leaving a note on a colleague's desk. You continue with your own work.

- **Example:** "Order 42 was created. Please send an email."
- **Good:** the other side can be slow, or even down for a while.
- **Bad:** you do not know the result immediately. This is the message queue you know from Stage 2.

```mermaid
flowchart TD
    A{"Does the user need the answer now?"}
    A -->|"Yes"| B["Call and wait: REST or gRPC"]
    A -->|"No"| C["Send a message: Kafka"]
    B --> D["Check a card, check the stock"]
    C --> E["Send emails, count sales, give points"]
```

Most real checkouts use both. Payment is a call. Emails, points and reports are messages.

## Why long chains are dangerous

Suppose one click causes this: Order → Payment → Fraud check → Customer → Address. Each service waits for the next.

### The time adds up

If each step takes 40 ms, five steps take `5 × 40 = 200 ms`. If one of them has a bad day, the user waits for all of it.

### The failures multiply

Suppose each service works 99% of the time. That sounds good. But all five must work **at the same moment**:

`0.99 × 0.99 × 0.99 × 0.99 × 0.99 = 0.951`

So about **5 of every 100** requests fail, even though every single service is "99% fine".

```mermaid
flowchart TD
    A["1 service: 99% succeed"] --> B["2 in a chain: 98%"]
    B --> C["5 in a chain: 95%"]
    C --> D["10 in a chain: 90%"]
```

Think of a chain of people passing a bucket of water. The more people there are, the more chances to drop it.

### How to shorten a chain

1. **Send a message** for everything that can wait.
2. **Call at the same time.** If the order service needs stock and address, and they do not depend on each other, ask both at once.
3. **Keep a small copy.** The order service can store the delivery address inside the order. Then it does not have to ask later.
4. **Ask whether the services should be one.** If two services always need each other, they may belong together.

## Never wait forever

Every call needs a time limit, called a **timeout**. There are two:

| Timeout | It limits | Example |
| :--- | :--- | :--- |
| **Connect** | Waiting for the other side to pick up the phone | 1 second |
| **Read** | Waiting for the answer after they picked up | 2 to 3 seconds |

**What breaks without a timeout?** Suppose payments hang and never answer. Each order request keeps one Tomcat thread waiting. After 200 requests, all 200 threads are stuck. Now the order service cannot even show a simple page. One sick service has made another one sick.

The next stage has a whole lesson about this.

### A timeout does not mean "it failed"

You ask the payment service to charge ₹500. After 3 seconds, there is no answer. Was the customer charged?

**You do not know.** Maybe the request never arrived. Maybe the money was taken, and only the answer was late.

So before you try again, send an **idempotency key**, which you know from the API Design lesson. Then a second attempt cannot charge twice.

## REST or gRPC?

Both are for "call and wait".

| | REST with JSON | gRPC |
| :--- | :--- | :--- |
| Format | Text that people can read | Small binary messages |
| Speed | Good | Usually faster |
| Try it out | Easy, even in the browser | Needs special tools |
| Rules for messages | Optional | Fixed in a shared file |
| Best for | Most services | Very many calls between services |

Start with REST. Consider gRPC when you have measured that the calls themselves are too slow.

## Spring Boot connection

You could build each request by hand. But Spring can do it for you: you write an **interface**, and Spring writes the HTTP code. This is called a **declarative client**.

### OpenFeign

Add `spring-cloud-starter-openfeign` and put `@EnableFeignClients` on your main class. Then:

```java
@FeignClient(name = "payment-service", url = "${payment.base-url}")
public interface PaymentClient {

    @PostMapping("/payments")
    PaymentResult charge(@RequestHeader("Idempotency-Key") String key,
                         @RequestBody PaymentRequest request);
}
```

You never write the class. Use it like any other bean:

```java
@Service
public class CheckoutService {

    private final PaymentClient payments;

    public CheckoutService(PaymentClient payments) {
        this.payments = payments;
    }

    public PaymentResult pay(Order order) {
        return payments.charge("order-" + order.getId(),
                new PaymentRequest(order.getId(), order.getTotal()));
    }
}
```

`payments.charge(...)` **looks** like a normal method call. It is not. It is a network call that can be slow or fail.

Set the time limits yourself:

```yaml
spring:
  cloud:
    openfeign:
      client:
        config:
          default:
            connectTimeout: 1000
            readTimeout: 3000
```

The default read timeout in OpenFeign is 60 seconds, which is far too long for a user who is waiting.

### Spring's own version

Newer Spring versions can do the same without OpenFeign:

```java
public interface StockClient {

    @GetExchange("/stock/{sku}")
    StockDto find(@PathVariable String sku);
}
```

```java
@Bean
StockClient stockClient(RestClient.Builder builder,
                        @Value("${stock.base-url}") String baseUrl) {
    SimpleClientHttpRequestFactory http = new SimpleClientHttpRequestFactory();
    http.setConnectTimeout(Duration.ofSeconds(1));
    http.setReadTimeout(Duration.ofSeconds(3));

    RestClient client = builder.baseUrl(baseUrl).requestFactory(http).build();
    return HttpServiceProxyFactory
            .builderFor(RestClientAdapter.create(client))
            .build()
            .createClient(StockClient.class);
}
```

**Which one?** OpenFeign is very common in existing projects, so you should know it. Its team now recommends Spring's own version for new projects.

## Real-world example

Here is an illustrative checkout. The first version calls everything and waits:

| Step | Time |
| :--- | :--- |
| Payment | 300 ms |
| Stock | 50 ms |
| Email | 400 ms |
| Loyalty points | 100 ms |
| Report | 150 ms |
| **Total** | **1,000 ms** |

If the points service is down, nobody can buy anything. That is absurd.

In the second version, the team asks one question for each step: "Must the customer wait for this?" Only payment and stock remain:

```mermaid
sequenceDiagram
    participant U as User
    participant O as Order service
    participant S as Stock
    participant P as Payment
    participant K as Kafka
    U->>O: Buy
    O->>S: Reserve one
    S-->>O: OK
    O->>P: Charge 500
    P-->>O: Paid
    O->>K: Order 42 was paid
    O-->>U: Thank you
    Note over K: Email, points and report follow later
```

Now it takes about 350 ms. If the points service is down, the customer does not notice, and the points arrive later.

## Trade-offs

| | Call and wait | Send a message |
| :--- | :--- | :--- |
| Answer | Immediately | Later, or never |
| If the other side is down | You have a problem | The message waits |
| Easy to follow | Yes | Harder |
| Extra system | No | A broker such as Kafka |
| Data | Up to date | May be a little behind |

## Confusion trap

### Mistake 1: "A Feign method is like a normal method"
**Wrong idea:** It is only a method call, so calling it in a loop is fine.
**Correct idea:** Each call goes over the network. A loop with 100 items makes 100 calls. Ask for all 100 in one request instead.

### Mistake 2: "The timeout happened, so nothing was charged"
**Wrong idea:** No answer means no action.
**Correct idea:** The work may be finished. Use an idempotency key before you try again.

### Mistake 3: "Messages are always better"
**Wrong idea:** Make everything asynchronous.
**Correct idea:** If the user needs the result now, a message only makes it more complicated.

## Interview tip

**Question:** "How should your services talk to each other?"

**A strong answer:**

> It depends on whether the caller needs an answer now. For a payment, I would use a direct REST call with short timeouts and an idempotency key. For emails, points and reports, I would publish an event to Kafka, so checkout does not depend on them. I would avoid long chains of waiting calls. The delays add up, and the failures multiply: five services at 99% give only about 95%.

**Follow-up questions:**

- "Payment timed out. What do you do?" I do not know the result. I ask for the status, or try again with the same key.
- "When would you use gRPC?" For very many internal calls, when measuring shows that REST is too slow.
- "How do you avoid 100 calls in a loop?" Offer an endpoint that takes many IDs at once.

## Key takeaways

1. **Synchronous** means call and wait. **Asynchronous** means send and continue.
2. Ask one question: does the user need the answer **now**?
3. In a chain, delays add up and failures multiply.
4. Five services at 99% give about 95% together.
5. Set a **connect** and a **read** timeout for every call.
6. After a timeout, you do not know what happened. Use an idempotency key.
7. **OpenFeign** and Spring's HTTP interfaces turn an interface into a network client.
8. A client method looks local, but it is a network call.

## Quick check

### Should "send a receipt by email" be a call or a message?
A message. The customer does not need to wait for it.

### Four services in a chain each work 99% of the time. How often do all of them work?
`0.99 × 0.99 × 0.99 × 0.99`, which is about 96%.

### What is the difference between a connect timeout and a read timeout?
Connect limits the time to reach the other side. Read limits the time to wait for its answer.

### A payment call timed out. Was the customer charged?
You cannot know. Check the status, or repeat the request with the same idempotency key.

### Why is a Feign call inside a loop a bad idea?
Every round makes a network call. 100 items mean 100 calls. Send them together instead.

## Next

**Config Server.** We now have many services, and each needs settings: addresses, time limits and passwords. Next, you will learn how to manage them without editing 20 files.
