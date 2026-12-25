## What and why

In the last lesson, we protected our URL shortener by limiting the number of requests. We just said "limit them". But how does that work when many servers share the traffic?

Three things can go wrong without a limit:

- **An attack:** someone tries 10,000 passwords per minute on your login page.
- **An accident:** a customer's script has a bug and calls your API in an endless loop.
- **Unfairness:** one user takes so much that everybody else gets slow answers.

> **In one minute:** A rate limiter counts how many requests each user makes. If there are too many, it refuses with code 429 and says when to try again. The counters live in Redis, so that all servers share them.

Think of a ride in a theme park. A member of staff lets 20 people in every five minutes. If you arrive too early, you wait. Nobody is angry with you, but the ride does not break.

## What must it do?

### Functional requirements

1. Limit requests per user, per API key or per IP address.
2. Have different rules for different endpoints. For example, 5 logins per minute, but 100 product pages per minute.
3. Tell the caller clearly that they were too fast, and when they may try again.
4. Allow rules to be changed without a new release.

### Non-functional requirements

- **Very fast:** it runs before **every** request, so it may add only about 1 to 5 ms.
- **Shared:** the limit must be right even with many servers.
- **Safe when it fails:** if the rate limiter has a problem, the shop must not stop.
- **Small:** counters for millions of users must fit into memory.

Does it have to be perfectly exact? Usually not. If someone gets 102 requests instead of 100, nobody is hurt. This freedom helps us a lot.

## Estimation

Assumptions:

- 5,000 requests per second on average.
- 1 million different users are active per day.

| What | Calculation | Result |
| :--- | :--- | :--- |
| At the busiest time | 5,000 × 5 | **25,000 checks per second** |
| Memory per user | One small entry | About **200 bytes** |
| Memory in total | 1 million × 200 bytes | **200 MB** |

**So we need:** something very fast with little data. This is a perfect job for Redis. One Redis server can often handle 25,000 small operations per second, but we should test it and keep some room.

MySQL would be a bad choice. We would write to disk 25,000 times per second for numbers that nobody needs a minute later.

## API design

A rate limiter normally has no address of its own. It sits in front of the others. What the caller sees is the answer when they are too fast:

```http
GET /api/v1/orders

HTTP/1.1 429 Too Many Requests
Retry-After: 12
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 0

{
  "code": "TOO_MANY_REQUESTS",
  "message": "Please try again in 12 seconds"
}
```

- `429` means "too many requests".
- `Retry-After` says how many seconds to wait. Well-written programs read this.
- The `X-RateLimit` headers are a common habit, not an official standard. Send them with normal answers as well, so that callers can slow down in time.

The rules can be a simple list:

| Endpoint | Limit | Counted per |
| :--- | :--- | :--- |
| `POST /login` | 5 per minute | Account and IP address |
| `GET /products` | 100 per minute | User |
| `POST /payments` | 10 per minute | User |

## Data model

In Redis, we need one small entry for each user and rule. The name of the key contains both:

`limit:login:user42`

What is inside depends on the method, as you will see soon. Every key gets a **TTL**, so that Redis forgets users who are gone. Without it, memory would fill up slowly.

## Simple design

With one server, you can keep a counter in memory:

```mermaid
flowchart TD
    A["Request from user 42"] --> B{"Fewer than 100 this minute?"}
    B -->|"Yes"| C["Count it and continue"]
    B -->|"No"| D["Answer 429"]
```

For one server, this is a good solution. You do not even need Redis.

## What breaks as traffic grows

1. **Several servers count separately.** With 4 servers and a limit of 100, a user can make up to **400** requests, because each server sees only its own part.
2. **Two requests at the same moment.** Both read "99", both think that one more is fine, and both write "100". There were 101 requests.
3. **The edge of the minute.** You will see this problem in the first deep dive.
4. **Redis becomes slow.** Every request waits for it. A small helper would then stop the whole shop.

## Final architecture

```mermaid
flowchart TD
    U["Users"] --> LB["Load balancer"]
    LB --> G1["Gateway 1"]
    LB --> G2["Gateway 2"]
    G1 --> R["Redis: shared counters"]
    G2 --> R
    G1 --> S["Services"]
    G2 --> S
    C["List of rules"] -.-> G1
    C -.-> G2
```

- The limiter runs inside the **API gateway**. Requests that are refused never reach the services.
- All gateways share the counters in **Redis**.
- The rules are kept in the memory of each gateway and are loaded again every minute or so.

## Deep dive 1: how do you count?

There are four well-known methods. We use a limit of 100 per minute.

### Method 1: fixed window

Count from 12:00:00 to 12:00:59. Then start again at zero.

- **Good:** very easy. One number for each user.
- **Bad:** the edge. Someone sends 100 requests at 12:00:58 and another 100 at 12:01:01. Both are allowed. That makes **200 requests in 3 seconds**.

```mermaid
flowchart TD
    A["12:00:58: 100 requests"] --> B["Allowed: the first minute is full"]
    B --> C["12:01:00: the counter goes back to 0"]
    C --> D["12:01:01: 100 more requests"]
    D --> E["Allowed too: 200 in 3 seconds"]
```

### Method 2: a list of times

Save the time of each request. For a new one, count how many happened in the last 60 seconds.

- **Good:** exact.
- **Bad:** it needs a lot of memory. With a limit of 1,000, you save 1,000 times for each user.

### Method 3: sliding window counter

Use two counters: this minute and the last one. Then estimate.

Suppose it is 12:01:15. A quarter of the minute has passed. So three quarters of the last 60 seconds belong to the minute before.

- Last minute: 80 requests. This minute: 30 so far.
- Estimate: `80 × 0.75 + 30 = 90`
- 90 is below 100, so the request is allowed.

This method is:

- **Good:** very little memory, and no problem at the edge.
- **Bad:** an estimate, because it assumes that the requests were spread evenly. That is close enough.

### Method 4: token bucket

Imagine a bucket that can hold 20 coins. Every second, 2 new coins fall in. If it is full, extra coins are lost. Each request costs one coin. No coin, no request.

```mermaid
flowchart TD
    F["2 new coins per second"] --> B["Bucket: at most 20 coins"]
    R["A request arrives"] --> Q{"Is there a coin?"}
    B --> Q
    Q -->|"Yes"| A["Take one and continue"]
    Q -->|"No"| X["Answer 429"]
```

- After a quiet time, the bucket is full. The user can make 20 quick requests.
- After that, they get 2 per second.
- **Good:** it allows short bursts, which are normal. Opening one page may cause 10 requests at once.
- **Bad:** you have to choose two numbers instead of one.

### Which one?

| Method | Memory | Exact? | Allows bursts |
| :--- | :--- | :--- | :--- |
| Fixed window | Very little | Weak at the edge | Double at the edge |
| List of times | A lot | Yes | No |
| Sliding window counter | Very little | Almost | No |
| Token bucket | Very little | Yes | Yes, as many as you choose |

For a public API, the **token bucket** is a good first choice.

## Deep dive 2: two requests at the same moment

Look at this order of events, with a limit of 100:

```mermaid
sequenceDiagram
    participant G1 as Gateway 1
    participant R as Redis
    participant G2 as Gateway 2
    G1->>R: How many?
    R-->>G1: 99
    G2->>R: How many?
    R-->>G2: 99
    Note over G1,G2: Both think: one more is fine
    G1->>R: Write 100
    G2->>R: Write 100
    Note over R: 101 requests were allowed
```

This is called a **race condition**. The result depends on who is faster.

The solution is to do reading, checking and writing in **one** step that nobody can interrupt. Such a step is called **atomic**.

In Redis, you can send a small program, called a **Lua script**. Redis runs it completely before it does anything else. For our token bucket:

```lua
local capacity = tonumber(ARGV[1])
local perSecond = tonumber(ARGV[2])

local time = redis.call('TIME')
local now = tonumber(time[1]) + tonumber(time[2]) / 1000000

local saved = redis.call('HMGET', KEYS[1], 'tokens', 'last')
local tokens = tonumber(saved[1]) or capacity
local last = tonumber(saved[2]) or now

tokens = math.min(capacity, tokens + (now - last) * perSecond)

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'last', now)
redis.call('EXPIRE', KEYS[1], math.ceil(capacity / perSecond) + 1)
return allowed
```

Step by step:

1. Read how many coins were left, and when we last looked.
2. Add the coins that have fallen in since then. Nobody has to refill buckets all the time.
3. If there is at least one coin, take it.
4. Save the result. The key disappears when the bucket would be full again anyway.

We use the clock of **Redis**, because the clocks of our gateways may differ a little. This way of writing it needs Redis 5 or newer.

You do not have to learn this script by heart. In an interview, it is enough to say **why** it must be one step.

## Failure handling

### Redis does not answer

First, set a very short timeout, such as 20 ms. Then decide:

| | Let requests through | Refuse requests |
| :--- | :--- | :--- |
| Name | **Fail open** | **Fail closed** |
| Effect | The shop works, without limits | Users get errors |
| Fits | Product pages, search | Login, sending text messages |

Why refuse for logins? Because an attacker could overload Redis on purpose, and then try passwords without any limit.

A middle way: if Redis is down, each gateway counts by itself for a while. This is not exact, but much better than nothing.

### Other questions

- **Many people behind one IP address:** a whole college may share one. So limit by user when someone is logged in, and use the IP address only for guests, with a higher limit.
- **False addresses:** a header such as `X-Forwarded-For` can be faked. Trust it only if your own load balancer has set it.
- **A huge attack:** a rate limiter in your gateway cannot stop millions of requests per second. That is the job of a CDN or a special protection service in front of it.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Ask: limit whom? Where does it sit? How exact? |
| 5 to 10 min | Maths: 25,000 checks per second, 200 MB |
| 10 to 20 min | One server first. Then show why separate counters fail |
| 20 to 35 min | Compare the methods, and explain the race condition |
| 35 to 45 min | Redis fails: open or closed? Shared IP addresses |

**Do not list all four methods in detail.** Explain the edge problem, and then choose one and give your reason.

## Spring Boot connection

**Spring Cloud Gateway** already has a token bucket that uses Redis. Add `spring-boot-starter-data-redis-reactive` to the gateway:

```yaml
spring:
  cloud:
    gateway:
      routes:
        - id: orders
          uri: http://order-service:8080
          predicates:
            - Path=/api/orders/**
          filters:
            - name: RequestRateLimiter
              args:
                redis-rate-limiter.replenishRate: 2
                redis-rate-limiter.burstCapacity: 20
                key-resolver: "#{@userKey}"
```

- `replenishRate` is the number of new coins per second.
- `burstCapacity` is the size of the bucket.
- In newer versions, these settings are under `spring.cloud.gateway.server.webflux`.

The gateway must know whom to count:

```java
@Configuration
public class RateLimitConfig {

    @Bean
    KeyResolver userKey() {
        return exchange -> exchange.getPrincipal()
                .map(Principal::getName)
                .defaultIfEmpty("guest:" + clientAddress(exchange));
    }

    private static String clientAddress(ServerWebExchange exchange) {
        InetSocketAddress address = exchange.getRequest().getRemoteAddress();
        return address == null ? "unknown" : address.getAddress().getHostAddress();
    }
}
```

- For logged-in users, we use the name from the **checked** login.
- Never use a header such as `X-User-Id` that comes directly from outside. Anyone could write a new number for each request and avoid the limit.
- If a load balancer stands in front, set up forwarded headers. Otherwise all guests seem to have the address of the load balancer, and share one limit.

**Good to know:** if Redis cannot be reached, this limiter lets requests through. So for logins, you need an extra protection.

If you have one normal Spring Boot app without a gateway, look at the library **Bucket4j**.

## Real-world example

**GitHub** and **Stripe** describe their limits in their public documentation. Both answer with 429 in many cases, and tell programs to slow down and try again later. Stripe has also written publicly about using token buckets.

Look at any large public API before you design your own. You will find the same ideas: a limit per user, clear headers and a hint about when to come back.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Counters in Redis | One limit for all servers | An extra 1 ms for each request |
| Token bucket | Short bursts are fine | Two numbers to choose |
| Fail open for products | The shop stays open | No protection for a while |
| In the gateway | One place for everything | It does not limit calls between services |

Could you count in memory on each server and only sometimes compare with Redis? Yes. It is faster but less exact. Very large systems do this.

## Confusion trap

### Mistake 1: "Each server can count for itself"
**Wrong idea:** With 4 servers, I set the limit to 25 each.
**Correct idea:** Traffic is never shared perfectly, and the number of servers changes. Use shared counters.

### Mistake 2: "Read the number, check it and write it back"
**Wrong idea:** Three quick commands are fine.
**Correct idea:** Another server can act in between. Do it in one atomic step.

### Mistake 3: "If the rate limiter is down, block everything"
**Wrong idea:** Safety always comes first.
**Correct idea:** For product pages, that means a closed shop because of a small helper. Decide for each endpoint.

## Interview tip

**Question:** "Design a rate limiter for an API with many servers."

**A strong answer:**

> I would put it into the API gateway, so that refused requests never reach our services. The counters are in Redis, because all gateways must share them. I would use a token bucket. It allows short bursts and needs only two small values per user. Reading and updating must be one atomic step, so I would use a Lua script. Callers that are too fast get a 429 with Retry-After. If Redis fails, product pages stay open, but the login is protected more strictly.

**Follow-up questions:**

- "What is the problem with a fixed window?" At the edge of the minute, someone can send double the limit in a few seconds.
- "How do you limit people who are not logged in?" By IP address, with a higher limit, because many people may share one.
- "Is this enough against a large attack?" No. A CDN or a protection service must stop most of it earlier.

## Key takeaways

1. A **rate limiter** protects against attacks, bugs and unfair use.
2. Refuse with **429** and say when to try again.
3. With several servers, keep the counters in **Redis**.
4. A **fixed window** allows double the limit at the edge.
5. A **token bucket** allows short bursts and needs little memory.
6. Read, check and write in **one atomic step**.
7. Decide for each endpoint: **fail open** or **fail closed**.
8. Never trust a user ID or an address that the caller can fake.

## Quick check

### There are 5 servers with separate counters and a limit of 100. How many requests can a user make?
Up to 500, because each server counts only its own requests.

### What is the weak point of a fixed window?
The edge. A user can send the full limit at the end of one minute and again at the start of the next.

### A bucket holds 10 coins and gets 1 per second. It is full. How many requests can be made at once?
10. After that, one per second.

### Why must reading and writing be one step?
Otherwise two requests can read the same number, and both are allowed.

### Redis is down. What should happen to the login page?
It should stay protected, for example with a strict local limit. Otherwise attackers could try passwords freely.

### Why is limiting by IP address sometimes unfair?
Many people, such as a whole college, can share one address.

## Next

**Pastebin.** Our URL shortener stored a short link. What if users want to share a whole page of text? Next, you will see how larger content changes the design.
