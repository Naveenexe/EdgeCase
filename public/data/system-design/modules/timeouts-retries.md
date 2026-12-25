## What and why

In Stage 3, we split our app into services that call each other. In this stage, we ask: what happens when one of them has a problem?

Start with a sad story. The payment service becomes very slow. It does not crash. It just does not answer:

1. The order service calls it and waits.
2. Each waiting call keeps one Tomcat thread busy. There are 200 threads.
3. 100 new orders arrive per second. After **2 seconds**, all 200 threads are waiting.
4. Now nobody can use the order service. Even the simplest page does not load.

The order service was perfectly healthy. It died of waiting.

> **In one minute:** A timeout says, "I will not wait longer than this." A retry says, "Maybe it works the second time." Together, they hide small problems from users. Used carelessly, retries can turn a small problem into a big one.

Think of calling a friend. You let the phone ring for some time, then you hang up. You try again a few minutes later. You do not hold the phone all day, and you do not call 500 times in a row.

## Timeouts: stop waiting

You met two of these in the Service Communication lesson. Here is the third:

| Timeout | It limits | Typical value |
| :--- | :--- | :--- |
| **Connect** | Reaching the other side | 0.5 to 1 second |
| **Read** | Waiting for its answer | 1 to 3 seconds |
| **Total** | Everything together, with all retries | What a user accepts, such as 5 seconds |

```mermaid
sequenceDiagram
    participant O as Order service
    participant P as Payment service
    O->>P: Charge 500
    Note over P: Very slow today
    Note over O: 2 seconds have passed
    O->>O: Give up, free the thread
    Note over O: Other users can still be served
```

### How do you choose the number?

Do not guess. Look at how fast the service normally is. If 99 of 100 calls finish within 400 ms, then a timeout of about 1 second is reasonable.

- **Too short:** you give up on calls that would have worked.
- **Too long:** your threads are stuck for too long.

Set timeouts on **everything** that leaves your app: other services, databases, Redis and email servers. Many libraries wait very long, or forever, unless you tell them otherwise.

## Retries: try again

Many problems last only a moment. A network cable flickers. A server is restarting. If you try again 200 ms later, it works, and the user never notices.

But not every error deserves a second try.

### What should you retry?

| Answer | Retry? | Why |
| :--- | :--- | :--- |
| Could not connect | Yes | The server may be back soon |
| 503 Service unavailable | Yes | "Try later" is what it means |
| 429 Too many requests | Yes, but wait longer | You were too fast |
| 400 Bad request | **No** | The same mistake gives the same answer |
| 401 or 403 | **No** | You will not be allowed the second time either |
| 404 Not found | **No** | It will not suddenly appear |

In short: retry when the problem may go away **by itself**.

### Wait longer each time

If a service is struggling, calling it again immediately makes things worse. So wait, and wait longer after every failure:

- First retry after 200 ms
- Second after 400 ms
- Third after 800 ms

This is called **exponential backoff**.

### Add a bit of luck

Suppose 1,000 users fail at the same moment. All of them wait exactly 200 ms. Then all 1,000 try again **together**, and the service falls over again.

The fix is a small random part in each wait. Some try after 130 ms, and others after 270 ms. This is **jitter**, which you met in the lesson about WebSockets.

```mermaid
flowchart TD
    A["1,000 calls fail together"] --> B{"How do they wait?"}
    B -->|"All exactly 200 ms"| C["1,000 calls hit at once again"]
    B -->|"200 ms, more or less"| D["The calls are spread out"]
    D --> E["The service can recover"]
```

### Stop at some point

Two or three attempts in total are enough. If it still fails, it is not a small problem. Tell the user honestly.

## Two ways retries can hurt you

### 1. Doing something twice

You ask to charge ₹500, and get a timeout. You remember from the last stage: **you do not know** whether the money was taken.

If you just repeat the call, the customer may pay twice. So:

- **Reading** is safe to repeat.
- **Changing** something is safe only with an **idempotency key**. Use the **same** key for every attempt.

### 2. Retries that multiply

Suppose three services stand in a row, and each one tries 3 times:

1. The gateway calls orders 3 times.
2. For each of these, orders calls payments 3 times: `3 × 3 = 9`.
3. For each of these, payments calls the bank 3 times: `9 × 3 = 27`.

```mermaid
flowchart TD
    U["1 click"] --> G["Gateway: 3 attempts"]
    G --> O["Orders: 9 attempts"]
    O --> P["Payments: 27 calls to the bank"]
```

One click becomes **27 calls** to a bank that is already in trouble. This is called a **retry storm**.

**The fix:** retry in **one** place only, normally right next to the thing that fails. The others just pass the error on.

Large systems also use a **retry budget**. For example, "At most 10% of our calls may be retries." If everything fails, retrying stops by itself.

## Do the times fit together?

Suppose the gateway waits 5 seconds. The order service calls payments with a 3-second timeout and 3 attempts. In the worst case, it needs:

`3 + 0.2 + 3 + 0.4 + 3 = 9.6 seconds`

The gateway gave up after 5. The user has seen an error, but the order service is still working, for nobody.

So check it: **the caller must wait longer than everything inside takes in total.** Here, two attempts of 2 seconds each would fit: `2 + 0.2 + 2 = 4.2 seconds`.

## Spring Boot connection

First, the timeouts:

```java
@Configuration
public class PaymentClientConfig {

    @Bean
    RestClient paymentClient(RestClient.Builder builder) {
        SimpleClientHttpRequestFactory http = new SimpleClientHttpRequestFactory();
        http.setConnectTimeout(Duration.ofMillis(800));
        http.setReadTimeout(Duration.ofSeconds(2));

        return builder
                .baseUrl("http://payment-service:8080")
                .requestFactory(http)
                .build();
    }
}
```

For retries, a common library is **Resilience4j**. Add `resilience4j-spring-boot3` and `spring-boot-starter-aop`:

```yaml
resilience4j:
  retry:
    instances:
      payment:
        maxAttempts: 2
        waitDuration: 200ms
        enableExponentialBackoff: true
        exponentialBackoffMultiplier: 2
        enableRandomizedWait: true
        randomizedWaitFactor: 0.5
        retryExceptions:
          - org.springframework.web.client.ResourceAccessException
          - org.springframework.web.client.HttpServerErrorException
```

- `maxAttempts: 2` means two in total: the first call and one retry.
- `ResourceAccessException` is what `RestClient` throws for timeouts and connection problems.
- `HttpServerErrorException` covers answers that begin with 5. Errors that begin with 4 are not on the list, so they are not repeated.

Then:

```java
@Service
public class PaymentGateway {

    private final RestClient paymentClient;

    public PaymentGateway(RestClient paymentClient) {
        this.paymentClient = paymentClient;
    }

    @Retry(name = "payment")
    public PaymentResult charge(PaymentRequest request, String key) {
        return paymentClient.post()
                .uri("/payments")
                .header("Idempotency-Key", key)
                .body(request)
                .retrieve()
                .body(PaymentResult.class);
    }
}
```

**The key comes from outside.** If you created a new one inside `charge`, every attempt would have a different key, and the protection would be gone.

As with `@Cacheable`, the annotation works only when **another** class calls the method.

## Real-world example

Large cloud companies publish advice about this. **Amazon** has written publicly about using timeouts, backoff and jitter together, and its AWS libraries already include retries.

That last point is useful to know. If the AWS library already tries 3 times, and you add your own 3 attempts, you have 9.

An illustrative small problem, seen from both sides:

- A network device restarts, and calls fail for 100 ms.
- Attempt 1 fails. The app waits about 200 ms.
- Attempt 2 works.
- The user waited a quarter of a second longer and saw no error.

## Trade-offs

| | Good | Bad |
| :--- | :--- | :--- |
| Timeout | Protects your threads | May give up a little too early |
| Retry | Hides short problems | More load, and a longer wait |
| Backoff and jitter | Gives the service time to recover | The user waits longer |

**When not to retry:** when the user can easily press the button again, or when the service has been down for minutes. The next lesson has a better tool for that.

## Confusion trap

### Mistake 1: "More retries make my app more reliable"
**Wrong idea:** 10 attempts are better than 2.
**Correct idea:** They add load to a service that is already struggling, and the user waits longer. Use 2 or 3.

### Mistake 2: "Retry every error"
**Wrong idea:** An error is an error.
**Correct idea:** A 400 or 404 gives the same answer each time. Retry only problems that may go away.

### Mistake 3: "A timeout means that nothing happened"
**Wrong idea:** So repeating a payment is safe.
**Correct idea:** The other side may have finished. Repeat a change only with the same idempotency key.

## Interview tip

**Question:** "A service that you depend on becomes slow. How do you protect yours?"

**A strong answer:**

> First, every remote call needs a connect and a read timeout. Otherwise, my threads wait forever, and my own service dies too. For short problems, I would retry once or twice, with exponential backoff and jitter. I would retry only errors that may go away, not 4xx errors. Payments need the same idempotency key for every attempt. I would retry in one layer only, because three layers with three attempts each make 27 calls.

**Follow-up questions:**

- "How do you choose a timeout?" Look at the normal p99, and add some room.
- "Why jitter?" So that thousands of clients do not come back at the same moment.
- "What if the service stays down for 10 minutes?" Use a circuit breaker.

## Key takeaways

1. A slow service is dangerous, because it makes its callers wait too.
2. Set a **timeout** on every call that leaves your app.
3. Retry only problems that may go away by themselves.
4. Use **exponential backoff**: wait longer after every failure.
5. Add **jitter**, so that clients do not return all together.
6. Two or three attempts in total are enough.
7. Repeat a change only with the same **idempotency key**.
8. Retry in **one** layer. Retries in several layers multiply.

## Quick check

### Why can a slow service be worse than a crashed one?
A crashed one fails at once. A slow one keeps your threads waiting until none are left.

### Should you retry a 404?
No. The thing does not exist, and it will not exist 200 ms later.

### What is exponential backoff?
Waiting longer after every failure, for example 200, 400 and then 800 ms.

### Why do we add a random part to the wait?
Otherwise all clients that failed together would also come back together.

### Two layers each try 4 times. How many calls can reach the last service?
`4 × 4 = 16` calls for one click.

### A payment timed out. How do you try again safely?
Send the same idempotency key, so the payment service can recognise the second attempt.

## Next

**Circuit Breakers.** Retries help when a problem lasts for a second. But what if a service is down for ten minutes? Next, you will learn how to stop calling it for a while, and what to show your users in the meantime.
