## What and why

In the last lesson, we used timeouts and retries for short problems. Now the recommendation service, which shows "Products you may like", is down for **ten minutes**.

Every user who opens the home page now waits 2 seconds for a timeout. Maybe twice, because of the retry. We already know that the call will fail. Why do we keep trying?

It hurts both sides:

- **Our users** wait for nothing.
- **The broken service** gets thousands of calls while it is trying to restart.

> **In one minute:** A circuit breaker watches the calls to another service. If too many fail, it stops making calls for a while and fails at once. After some time, it lets a few calls through to test whether the service is back.

The name comes from your home. If something is wrong with the electricity, a small switch turns it off before the wires burn. You fix the problem, and then you turn it on again.

## The three states

A circuit breaker is always in one of three states.

| State | What happens | In your home |
| :--- | :--- | :--- |
| **Closed** | Calls go through, and it counts failures | The power is on |
| **Open** | No calls. It fails immediately | The switch is off |
| **Half-open** | A few test calls | You try the switch carefully |

**Watch out:** "closed" is the good state. This confuses almost everybody at first. In electricity, a closed circuit lets the current flow.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: Too many failures
    Open --> HalfOpen: 30 seconds have passed
    HalfOpen --> Closed: Test calls work
    HalfOpen --> Open: Test calls fail
```

### Step by step

Suppose the rule is: "Open if 50% of the last 20 calls failed."

1. **Closed.** Everything is normal. The breaker remembers the last 20 results.
2. The service goes down. Soon, 10 of the last 20 calls have failed. That is 50%.
3. **Open.** For the next 30 seconds, there are no calls at all. Each request gets its answer in less than 1 ms instead of 2 seconds.
4. **Half-open.** After 30 seconds, 5 test calls may go through.
5. If they work, the breaker closes. If they fail, it stays open for another 30 seconds.

### Slow calls count too

Remember that a slow service is as dangerous as a dead one. A good breaker also counts calls that take too long, such as more than 1.5 seconds.

## What do you show the user?

When the breaker is open, you still have to answer something. This is called a **fallback**.

### Good: something simpler

The personal recommendations are not available. So show a saved list of popular products. Most users will not notice any difference.

This is called **graceful degradation**: the app gets a little worse, but does not break. Think of a lift that is out of order. The building stays open, because there are stairs.

### Good: an honest message

For some things, there is no simpler version. If payments are down, say so: "We cannot take payments right now. Your cart is saved."

### Terrible: a lie

Never do this:

```java
// WRONG
private PaymentResult fallback(PaymentRequest request, Throwable error) {
    return PaymentResult.success();
}
```

The customer sees "Thank you", but nobody was charged. You then send products for free, or have to explain a mess later.

```mermaid
flowchart TD
    A["The breaker is open"] --> B{"Is this only nice to have?"}
    B -->|"Yes: recommendations"| C["Show something simpler"]
    B -->|"No: payment"| D["Say honestly that it does not work"]
```

**Rule:** a fallback may show **less**. It must never say something **false**.

## Bulkheads: do not let one leak sink the ship

A ship is divided into sections by walls called **bulkheads**. If one section fills with water, the walls keep the others dry.

We can do the same with threads. Our app has 200 threads. We say: "At most 25 calls to recommendations at the same time."

- Recommendations hang. 25 threads are stuck.
- Request number 26 gets a fallback at once.
- The other **175** threads still handle login and checkout.

```mermaid
flowchart TD
    T["200 threads"] --> A["At most 25 for recommendations"]
    T --> B["The rest for everything else"]
    A --> X["Stuck, but only these"]
    B --> Y["Login and checkout still work"]
```

**Why do we need both?** The breaker needs some failures before it opens. The bulkhead protects you during that time.

## All four tools together

| Tool | Question it answers |
| :--- | :--- |
| **Timeout** | How long do I wait for one call? |
| **Retry** | Was it only a short problem? |
| **Circuit breaker** | Is the service really down? Then stop calling |
| **Bulkhead** | How much of my app may this service use? |

And a **fallback** says what the user sees.

You do not need all of them everywhere. A timeout is a must for every call. Add the others where a failure would really hurt.

## Spring Boot connection

We use **Resilience4j** again, the library from the last lesson:

```yaml
resilience4j:
  circuitbreaker:
    instances:
      recommendations:
        slidingWindowSize: 20
        minimumNumberOfCalls: 10
        failureRateThreshold: 50
        slowCallDurationThreshold: 1500ms
        slowCallRateThreshold: 50
        waitDurationInOpenState: 30s
        permittedNumberOfCallsInHalfOpenState: 5
  bulkhead:
    instances:
      recommendations:
        maxConcurrentCalls: 25
        maxWaitDuration: 0ms
```

- `slidingWindowSize: 20` looks at the last 20 calls.
- `minimumNumberOfCalls: 10` means it decides nothing before it has seen 10. Otherwise one failure at night, when there are few users, would be "100% failures".
- `maxWaitDuration: 0ms` means that call number 26 does not wait for a free place.

The code:

```java
@Service
public class HomePageService {

    private final RecommendationClient recommendations;
    private final PopularProducts popular;

    public HomePageService(RecommendationClient recommendations, PopularProducts popular) {
        this.recommendations = recommendations;
        this.popular = popular;
    }

    @Bulkhead(name = "recommendations")
    @CircuitBreaker(name = "recommendations", fallbackMethod = "showPopular")
    public List<ProductDto> forUser(long userId) {
        return recommendations.find(userId);
    }

    private List<ProductDto> showPopular(long userId, Throwable error) {
        return popular.topTen();
    }
}
```

- The fallback needs the **same parameters**, plus the error at the end. The return type must match too. If something does not match, Resilience4j cannot find the method, and you get an error when you need it most.
- `popular.topTen()` must come from memory. A fallback that calls another service can fail too.

**Used together with `@Retry`:** by default, the retry is on the outside, so each attempt counts for the breaker. When the breaker is open, trying again is useless. Add `CallNotPermittedException` to `ignoreExceptions` in the retry settings.

### Which errors should count?

If a user asks for a product that does not exist, the answer is 404. The service works perfectly. So do not count 4xx errors as failures, or a few wrong links could open your breaker. You can list them under `ignoreExceptions` as well.

## Real-world example

**Netflix** made this pattern popular with a library called **Hystrix**, which it shared publicly. The idea was that a problem with one row on the home page must not stop people from watching films.

Hystrix is no longer developed. New Spring projects normally use Resilience4j.

An illustrative evening in an online shop:

1. 20:00: The recommendation database runs out of disk space, and calls hang.
2. A few seconds later, the breaker opens. The home page shows popular products.
3. Every 30 seconds, a few test calls check the service.
4. 20:09: The team fixes the disk. The next test calls work, and the breaker closes.
5. Checkout worked the whole time. Most customers noticed nothing.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Fast answers during a failure | The settings need some testing |
| The broken service can recover | It may open too early or too late |
| One failure does not spread | Fallbacks are extra code to write and test |

**When to use it:** for calls to other services or companies, when they can be down for longer than a moment.

**When not to:** inside your own app, for normal method calls. Also not for your only database. If nothing works without it, a fallback has little to offer.

**Watch it:** set an alert for when a breaker opens. A good fallback hides the problem from users, and it can hide it from **you** too.

## Confusion trap

### Mistake 1: "Closed means that calls are blocked"
**Wrong idea:** Closed sounds like a closed door.
**Correct idea:** Think of electricity. Closed means the current flows. **Open** means that calls are blocked.

### Mistake 2: "The fallback for payments returns success"
**Wrong idea:** The user should not see an error.
**Correct idea:** Never invent a success. Be honest, and keep the cart.

### Mistake 3: "With a circuit breaker, I do not need timeouts"
**Wrong idea:** The breaker handles everything.
**Correct idea:** The breaker only counts results. Without a timeout, a hanging call never gives a result. The timeout must come first.

## Interview tip

**Question:** "What is a circuit breaker, and when would you use one?"

**A strong answer:**

> It protects my service when another one is down for longer. It counts recent failures and slow calls. If too many fail, for example 50% of the last 20, it opens, and calls fail at once without using the network. After 30 seconds, it lets a few test calls through. If they work, it closes again. While it is open, I show something simpler, such as popular products. For payments, I show an honest error. I would combine it with timeouts, and with a bulkhead that limits how many threads one service can use.

**Follow-up questions:**

- "How is it different from a retry?" A retry says, "Try again." A breaker says, "Stop trying for now."
- "What is half-open?" The test phase, in which a few calls check whether the service is back.
- "What is a bulkhead?" A limit on how many calls to one service may run at the same time.

## Key takeaways

1. A **circuit breaker** stops calls to a service that keeps failing.
2. **Closed** is normal. **Open** blocks calls. **Half-open** tests.
3. Count **slow** calls as well as failed ones.
4. A **fallback** may show less, but must never lie.
5. A **bulkhead** limits how much of your app one service can use.
6. Timeouts must come first. A breaker needs results to count.
7. Do not count errors such as 404 as failures.
8. Set an alert for when a breaker opens.

## Quick check

### In which state do calls go through normally?
Closed. Like electricity, a closed circuit lets things flow.

### Why is failing at once better than waiting for a timeout?
The user gets an answer quickly, your threads stay free, and the broken service can recover.

### What happens in the half-open state?
A few test calls go through. If they work, the breaker closes. If not, it opens again.

### Payments are down. What is a good fallback?
An honest message, with the cart saved. Never pretend that the payment worked.

### There are 200 threads and a bulkhead of 25 for one service. It hangs. How many threads can still work?
175, because at most 25 can be stuck.

### Why do we need a minimum number of calls?
Otherwise one single failure could be counted as 100% and open the breaker.

## Next

**Logging.** Our system can now survive problems. But we also need to understand them. Next, you will learn how to follow one request through many services, using logs.
