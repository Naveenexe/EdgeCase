## What and why

In the caching lesson, we put **one** Redis server in front of MySQL. It worked very well. Now the app has grown, and that one server has three problems:

1. **Not enough memory.** We want to cache 180 GB, but the machine has 64 GB.
2. **Too many requests.** One Redis server runs commands mostly one at a time, so it has a limit.
3. **It can fail.** If it does, every request goes to MySQL at once, and MySQL may fail too.

> **In one minute:** A distributed cache spreads its data over several servers. Redis Cluster does this by cutting all the keys into 16,384 small groups, and giving each server some of the groups. Each server also has a copy that can take over.

This is the same idea as **sharding** and **replication**, which you already know. This time we use them for a cache.

## Why not use `hash % 3`?

With three Redis servers, we could choose one like this: `hash(key) % 3`.

You already saw the problem in the Consistent Hashing lesson. When we add a fourth server, about 75% of the keys get a new home. Those keys are now "missing", and all of those requests go to MySQL.

We need a way to add servers and move only a few keys.

## The answer: 16,384 slots

Redis Cluster puts a middle step between keys and servers. The middle step is called a **hash slot**.

Think of a large office with many letters to sort. Instead of deciding for each person, you make 16,384 numbered boxes. Each worker looks after some of the boxes. When a new worker joins, you hand over some boxes. You do not sort every letter again.

There are always exactly 16,384 slots. With three servers:

| Server | Slots it looks after | Data (example) |
| :--- | :--- | :--- |
| Redis 1 | 0 to 5460 | About 60 GB |
| Redis 2 | 5461 to 10922 | About 60 GB |
| Redis 3 | 10923 to 16383 | About 60 GB |

### Finding a key

1. The app wants `product:105`.
2. The Redis client in your app calculates `CRC16(key) % 16384`. CRC16 is only a hash function. Suppose the answer is **7210**.
3. The client has a small map of which server has which slots. Slot 7210 is on Redis 2.
4. It asks Redis 2 directly.

```mermaid
flowchart TD
    K["product:105"] --> H["Hash it: slot 7210"]
    H --> M["Look at the map"]
    M --> R1["Redis 1: 0 to 5460"]
    M ==> R2["Redis 2: 5461 to 10922"]
    M --> R3["Redis 3: 10923 to 16383"]
```

There is no extra server in the middle. The app goes straight to the right place.

### Adding a server

When Redis 4 joins, an administrator starts a command that moves some slots from each old server to the new one. Only the keys in those slots move, which is about a quarter of them. Everything else stays where it is, and the cache keeps working.

**Is this consistent hashing?** It solves the same problem, but it is not the ring you learned about. Redis uses a fixed number of slots, and people decide who gets which slots.

## What if my map is old?

Slots can move while your app is running. Redis handles this with two short answers:

- **MOVED:** "Slot 7210 lives on Redis 4 now." The client updates its map and asks Redis 4.
- **ASK:** "I am moving this slot right now. Ask Redis 4 this one time." The client does not change its map yet.

```mermaid
sequenceDiagram
    participant A as App
    participant R2 as Redis 2
    participant R4 as Redis 4
    A->>R2: Get product:105
    R2-->>A: MOVED, it is on Redis 4
    Note over A: Update the map
    A->>R4: Get product:105
    R4-->>A: Here it is
    A->>R4: Next time, ask directly
```

You do not write code for this. The Redis client in Spring Boot does it for you.

## Keys that must stay together

Redis has commands that use several keys at once, such as `MGET`. In a cluster, these keys may be on different servers, and Redis refuses:

`CROSSSLOT Keys in request don't hash to the same slot`

The fix is a **hash tag**. If part of a key is inside curly brackets, only that part is hashed:

- `cart:{42}` uses only `42`
- `session:{42}` uses only `42`

Both keys now land in the same slot, so one command can read both.

**Do not overuse it.** If you wrote `{shop}` in every key, all of your data would land on one server.

## What can go wrong?

### One server fails

Each main server, called a **primary**, has at least one **replica**. If a primary stops answering, the other primaries agree that it is gone, and its replica takes over.

Copying to replicas is asynchronous. So the last few writes before the crash may be lost. For a cache, this is fine, because the real data is in MySQL.

### One key is far too popular

A famous cricketer posts a photo, and 200,000 requests per second ask for `post:999`. That is one key, so it is in one slot, on one server. Adding ten more servers does **not** help. This is called a **hot key**.

Two common fixes:

1. **Keep it in each app server's memory** for 1 to 3 seconds. With 50 app servers and a 1-second copy, Redis gets only about 50 requests per second for that key.
2. **Make several copies** under different names, such as `post:999:1` to `post:999:10`. Each reader picks one at random, so the work is spread out.

```mermaid
flowchart TD
    U["200,000 requests per second"] --> A["50 app servers, each keeps a 1-second copy"]
    A -->|"About 50 per second"| R["Redis"]
    R -->|"Only on a miss"| M[("MySQL")]
```

A cache inside the app is often called **L1**, and Redis is then called **L2**. **Caffeine** is a popular Java library for L1.

### The whole cache is down

If every request suddenly goes to MySQL, it may fall over. To protect it:

- Use **short timeouts**, so a slow Redis does not block your app.
- **Limit** how many requests may go to MySQL at once.
- Show a simpler page if you must. A page without recommendations is better than no page.

## Spring Boot connection

Your code does not change much. You list some of the servers, and the client finds the rest:

```yaml
spring:
  data:
    redis:
      timeout: 500ms
      cluster:
        nodes:
          - redis-1:6379
          - redis-2:6379
          - redis-3:6379
        max-redirects: 3
      lettuce:
        cluster:
          refresh:
            adaptive: true
            period: 30s
```

- `timeout: 500ms` gives up quickly if Redis is slow.
- `max-redirects` limits how many times the client follows a MOVED or ASK answer.
- `adaptive` and `period` keep the slot map up to date. **Lettuce** is the Redis client that Spring Boot uses by default.

Reading two keys with a hash tag:

```java
@Service
public class CartCache {

    private final StringRedisTemplate redis;

    public CartCache(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public List<String> sessionAndCart(long userId) {
        String tag = "{" + userId + "}";
        return redis.opsForValue().multiGet(
                List.of("session:" + tag, "cart:" + tag));
    }
}
```

Both keys contain `{42}` for user 42, so they are in the same slot. One command reads both. A missing key comes back as `null`, so check for that.

## Real-world example

This is an illustrative setup for a large online shop with 100,000 requests per second and 300 GB of cached data:

- 6 primaries with about 50 GB of data each, plus free memory for growth.
- 6 replicas, each in a different data centre from its primary.
- A small L1 cache inside each app server for the ten most popular products.
- A limit on the number of queries that may reach MySQL if Redis has a problem.

Each primary answers about 17,000 requests per second, which is comfortable.

Cloud providers offer this as a service, such as **Amazon ElastiCache**, so you do not have to run it yourself.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Can hold more than one machine's memory | More servers to pay for and watch |
| Shares the requests | Commands with several keys need care |
| Survives the loss of a server | Does not fix hot keys by itself |

### Which setup do you need?

| Setup | Use it when |
| :--- | :--- |
| One Redis | Small app. A short outage is acceptable |
| One primary and replicas with **Sentinel** | The data fits on one machine, but you need automatic failover |
| **Redis Cluster** | The data or the traffic is too big for one machine |

**Sentinel** is a helper program that watches Redis and promotes a replica when the primary fails.

Many apps never need a cluster. A single Redis server is very fast.

## Confusion trap

### Mistake 1: "Redis Cluster uses a consistent hashing ring"
**Wrong idea:** It is the same ring as in the earlier lesson.
**Correct idea:** It uses 16,384 fixed slots. The goal is the same, but the method is different.

### Mistake 2: "More servers will fix my hot key"
**Wrong idea:** Traffic for one popular key is spread over all servers.
**Correct idea:** One key is always in one slot. Use a small local cache or several copies.

### Mistake 3: "Nothing else changes when we move to a cluster"
**Wrong idea:** Every command works as before.
**Correct idea:** Commands with several keys fail unless the keys share a slot. Check your code first.

## Interview tip

**Question:** "Your Redis server is full. How do you scale it?"

**A strong answer:**

> First, I would check what is in it. Old keys without a TTL or very large values may be wasting memory. If we really need more, I would use Redis Cluster. It splits keys into 16,384 slots and shares the slots between several primaries. The client hashes the key and goes directly to the right server. Each primary has a replica for failover. I would use hash tags for keys that must be read together, and a small local cache for very popular keys.

**Follow-up questions:**

- "What happens when you add a server?" Some slots move to it. Only the keys in those slots move.
- "Can you lose data in a failover?" Yes, the last few writes, because copying is asynchronous.
- "How do you handle a hot key?" A short local cache in each app server, or several copies.

## Key takeaways

1. A **distributed cache** spreads data over several servers.
2. Redis Cluster has **16,384 slots**. Each key belongs to one slot, and each slot to one primary.
3. Adding a server moves some slots, not all the keys.
4. **MOVED** and **ASK** tell the client where to look when slots move.
5. A **hash tag**, such as `{42}`, keeps related keys together.
6. A **hot key** is on one server only. Use a local cache or copies.
7. The last writes can be lost in a failover, so keep the real data in a database.
8. Protect your database for the day when the cache is down.

## Quick check

### Why is `hash % 3` a bad way to choose a Redis server?
When the number of servers changes, most keys get a new home. The cache would be almost useless for a while.

### What is a hash slot?
One of 16,384 small groups of keys. Each primary looks after some of the groups.

### What does MOVED mean?
The slot now belongs to another server. The client updates its map and asks there.

### How do you make sure that `cart` and `session` of user 42 are on the same server?
Use a hash tag, such as `cart:{42}` and `session:{42}`. Only `42` is hashed.

### One key gets 200,000 requests per second. Will more servers help?
No, because one key is always on one server. Keep a short copy in each app server instead.

### Is it a problem if a failover loses the last few writes?
Usually not for a cache, because the data can be loaded from the database again.

## Next

**CAP Theorem.** Our data is now spread over many servers that talk over a network. Networks break. Next, you will learn what a system must give up when its servers cannot reach each other.
