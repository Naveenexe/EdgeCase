## What and why

In the last lesson, we put several servers behind a load balancer. They all share one MySQL database, and now that database is the bottleneck.

Look at what it is doing. A popular product page is opened 10,000 times. MySQL finds the same product 10,000 times, and gives the same answer every time. That is wasted work.

> **In one minute:** A cache keeps copies of popular data in fast memory. The app looks there first and asks the database only if the data is missing. The hard part is making sure the copy does not become old and wrong.

Think of a chef. Salt stays on the counter, within reach. Rare spices stay in the storeroom. Walking to the storeroom for salt every time would be silly. The cache is the counter, and MySQL is the storeroom.

**Redis** is a very popular cache. It is a separate server that keeps data in memory, so it can answer in about 1 ms.

## How it works: cache-aside

The most common method is called **cache-aside**. The app looks in the cache first:

1. The app needs product 42. It asks Redis for the key `product:42`.
2. **Found?** This is a **cache hit**. Return it. MySQL is not used.
3. **Not found?** This is a **cache miss**. Read it from MySQL.
4. Save a copy in Redis with a time limit, such as 10 minutes.
5. Return it.

```mermaid
flowchart TD
    A["Need product 42"] --> B{"Is it in Redis?"}
    B -->|"Yes: hit"| C["Return it"]
    B -->|"No: miss"| D["Read it from MySQL"]
    D --> E["Save a copy in Redis for 10 minutes"]
    E --> C
```

The time limit is called the **TTL** (Time To Live). You met it in the DNS section of the first lesson. When it ends, Redis deletes the copy, and the next request loads a fresh one.

### How much does it help?

Suppose 10,000 requests arrive per second, and 90% are found in the cache. This 90% is called the **hit rate**.

| | Requests per second |
| :--- | :--- |
| Answered by Redis | 9,000 |
| Sent to MySQL | 1,000 |

MySQL now does one tenth of the work. If the hit rate rises to 95%, MySQL gets only 500. A small improvement in the hit rate can halve the database's work.

## What happens when data changes?

A cache is a copy, and copies can become wrong. Suppose the price changes from ₹500 to ₹400. Redis still says ₹500. Old data like this is called **stale** data.

There are three common ways to handle a change:

### 1. Update the database, then delete the copy

This is the usual choice with cache-aside.

1. Save the new price in MySQL.
2. Delete `product:42` from Redis.
3. The next reader misses, and loads the new price from MySQL.

```mermaid
sequenceDiagram
    participant A as App
    participant M as MySQL
    participant R as Redis
    A->>M: Set price to 400
    A->>R: Delete product:42
    Note over A,R: Later, someone opens the product
    A->>R: Get product:42
    R-->>A: Not found
    A->>M: Read product 42
    M-->>A: Price is 400
    A->>R: Save product:42
```

**Why delete it instead of updating it?** Two updates can happen at nearly the same moment. If they reach Redis in the wrong order, the older price stays there. Deleting avoids most of these problems.

### 2. Write-through

Write to the cache and the database together, every time.

- **Good:** the cache is always filled with fresh data.
- **Bad:** every write is slower, and you store things nobody may read.

### 3. Write-behind

Write to the cache only. Save to the database a little later.

- **Good:** writes are very fast.
- **Bad:** if the cache crashes before saving, that data is **lost**. Use it for things like view counts, never for payments.

## Why not keep it in each server's own memory?

You could put a `HashMap` inside your Spring Boot app. It would be even faster than Redis. But we have three servers:

1. The price changes, and server 1 clears its own copy.
2. Servers 2 and 3 still show the old price.
3. The user refreshes the page and sees the price jump back and forth.

With Redis, all servers share **one** copy, so they always agree.

| | Memory inside each server | Redis |
| :--- | :--- | :--- |
| Speed | Fastest | About 1 ms |
| Do all servers agree? | No | Yes |
| After a restart | Empty | Still there |

## Four things that go wrong

### Too many misses at once

A very popular key expires. In the next second, 2,000 requests miss together, and all of them go to MySQL. This is called a **cache stampede**.

```mermaid
flowchart TD
    A["A popular key expires"] --> B["2,000 requests miss together"]
    B -->|"Without a fix"| C["2,000 queries hit MySQL"]
    B -->|"With a fix"| D["1 request loads it, the others wait"]
    D --> E["1 query hits MySQL"]
```

**Fix:** let one request load the data while the others wait for it. Also add a small random time to each TTL, so that many keys do not expire together.

### Asking for things that do not exist

Someone keeps asking for product `-999`. It is not in Redis and not in MySQL, so every request reaches the database. This is called **cache penetration**.

**Fix:** save "not found" in the cache for a short time, and reject IDs that are clearly wrong.

### Memory gets full

Memory is smaller and more expensive than disk. When Redis is full, it must delete something, or it will refuse new data. This is called **eviction**.

**Fix:** set a memory limit and a rule. **LRU** (Least Recently Used) removes keys that nobody has used for a long time.

### Redis goes down

**Fix:** the app should read from MySQL instead of failing. But be careful: MySQL may not survive all the traffic at once. For important systems, run a standby Redis too.

## Spring Boot connection

Add `spring-boot-starter-data-redis` and `spring-boot-starter-cache`, then:

```properties
spring.cache.type=redis
spring.data.redis.host=localhost
spring.data.redis.port=6379
spring.cache.redis.time-to-live=10m
```

Turn caching on with `@EnableCaching` in a configuration class. Then:

```java
@Service
public class ProductService {

    private final ProductRepository productRepository;

    public ProductService(ProductRepository productRepository) {
        this.productRepository = productRepository;
    }

    @Cacheable(value = "products", key = "#id", sync = true)
    public ProductDto getProduct(Long id) {
        // This runs only on a cache miss
        return productRepository.findById(id)
                .map(ProductDto::from)
                .orElseThrow(ProductNotFoundException::new);
    }

    @CacheEvict(value = "products", key = "#id")
    @Transactional
    public void changePrice(Long id, BigDecimal price) {
        Product product = productRepository.findById(id)
                .orElseThrow(ProductNotFoundException::new);
        product.setPrice(price);
    }
}
```

- `@Cacheable` checks the cache first. If the product is there, the method does not run at all.
- `sync = true` lets one thread load a missing key while other threads on the **same server** wait. It does not coordinate different servers.
- `@CacheEvict` deletes the copy after the price changes.

**A common surprise:** these annotations work only when the method is called from **another** class. If a method in `ProductService` calls `getProduct` on itself, the cache is skipped.

Also make sure `ProductDto` can be stored in Redis. It must be `Serializable`, or you must set up JSON storage.

## Real-world example

An illustrative online shop could use Redis for several things:

| Data | Why it suits a cache |
| :--- | :--- |
| Product details | Read very often, changed rarely |
| Login sessions | Every server needs them, on every request |
| One-time passwords | Should disappear after 5 minutes, and TTL does that |
| Top sellers list | Slow to calculate, fine if it is a minute old |

It would **not** trust the cache for the final stock check during payment. That must come from the database.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Very fast reads | Data can be out of date |
| Much less work for the database | One more system to run |
| Handles sudden traffic | Memory costs more than disk |

**When to use it:** data that is read often, changes rarely, and can be a little old.

**When not to:** data that must be exactly right, such as a bank balance, or data that is read only once.

**Before adding a cache:** check for a missing index. It may solve the problem with one line of SQL.

## Confusion trap

### Mistake 1: "Redis is so fast that it can replace MySQL"
**Wrong idea:** Put everything in Redis and delete MySQL.
**Correct idea:** A cache holds copies. It may drop keys when it is full, and it can lose recent data in a crash. Keep the real data in the database.

### Mistake 2: "`@Cacheable` takes care of everything"
**Wrong idea:** Add one annotation, and old data is not a problem.
**Correct idea:** You must also remove the copy when the data changes, and set a TTL as a safety net.

### Mistake 3: "Cache everything"
**Wrong idea:** More caching is always better.
**Correct idea:** Rarely used data only wastes memory. Start with the few things that are read the most.

## Interview tip

**Question:** "The database is overloaded with reads. How would you use a cache?"

**A strong answer:**

> I would use cache-aside with Redis. The app checks Redis first. On a miss, it reads MySQL, stores the result with a TTL and returns it. When the data changes, I update MySQL and then delete the key, so the next read gets the fresh value. I would add a little random time to the TTL and let only one request reload a popular key, to avoid a stampede. If Redis is down, the app falls back to MySQL.

**Follow-up questions:**

- "Why delete the key instead of updating it?" Two updates may arrive in the wrong order and leave an old value.
- "Can users still see old data?" Yes, for a short time. The TTL limits how long.
- "What do you do when memory is full?" Use an eviction rule such as LRU.

## Key takeaways

1. A **cache** keeps copies of popular data in fast memory.
2. **Cache-aside:** check the cache, then the database, then save a copy with a TTL.
3. When data changes, update the database and **delete** the cached copy.
4. With several servers, use one shared Redis so they all agree.
5. A **stampede** is many misses at once. **Penetration** is asking for things that do not exist.
6. When memory is full, a rule such as **LRU** removes old keys.
7. The database holds the real data. The cache is only a copy.

## Quick check

### What is the difference between a cache hit and a miss?
A hit means the data was in the cache. A miss means it was not, so the app reads the database.

### 10,000 requests arrive per second with a 90% hit rate. How many reach MySQL?
1,000 per second, which is the 10% that miss.

### Why do we set a TTL?
Old copies then disappear by themselves. If you ever forget to delete one, the mistake does not last forever.

### A price changes. What should the app do?
Save the new price in the database, then delete the cached copy. The next read loads the new price.

### Why not use a `HashMap` in each server?
Each server would have its own copy. After a change, some would show the new price and others the old one.

### What is a cache stampede?
A popular key expires, and many requests miss at the same moment. They all hit the database together.

## Next

**Content Delivery Networks.** Redis makes our data fast, but photos and videos still travel across the world from our server. Next, you will learn how to keep them close to every user.
