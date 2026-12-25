## What and why

In the last lesson, we followed one request from the browser to MySQL and back. Everything worked. Now a user complains: **"Why did it take 2 seconds?"**

Users do not see your clean code. They see a loading spinner. To make it go away, you must find which step is slow.

Many beginners guess. They add another server, and nothing changes, because the server was never the problem. In this lesson you will learn to measure first and fix second.

> **In one minute:** Latency is how long one request takes. A bottleneck is the slowest or narrowest part of the system. Find it by measuring, fix it, and measure again. Fixing anything else does not help.

**Our system so far:** one Spring Boot server and one MySQL database.

## Latency and throughput

These two words are often mixed up.

| Word | Question it answers | Example |
| :--- | :--- | :--- |
| **Latency** | How long does one request take? | 300 ms |
| **Throughput** | How many requests finish per second? | 500 requests per second |

Think of a toll booth on a highway. Latency is how long one car spends at the booth. Throughput is how many cars pass every minute.

- **Open a second booth:** more cars pass per minute, but each car still waits the same time at the booth. Throughput improves, latency does not.
- **Use automatic payment:** each car passes faster, so more cars pass too. Both improve.

## Why the average can fool you

Ten users open their orders page:

- 9 users wait 50 ms.
- 1 user waits 2,550 ms.

The average is `(9 × 50 + 2,550) / 10 = 300 ms`. That sounds fine. But nobody waited 300 ms. Nine people were happy, and one person stared at a frozen screen.

So engineers use **percentiles** instead. Line up all requests from fastest to slowest, then ask:

| Name | Meaning |
| :--- | :--- |
| **p50** | Half of the requests are faster than this |
| **p95** | 95 out of 100 are faster. The slowest 5 are not |
| **p99** | 99 out of 100 are faster. The slowest 1 is not |

If p99 is 800 ms, then 1 in every 100 requests takes longer than 800 ms. With 1 million requests a day, that is 10,000 slow requests.

**Remember:** look at p95 and p99, not only the average.

## What is a bottleneck?

Turn a bottle of water upside down. It does not matter how wide the bottle is. The water comes out only as fast as the narrow neck allows.

Systems work the same way. Suppose:

- Your Spring Boot server can handle 10,000 requests per second.
- Your MySQL database can handle 1,000 queries per second.
- 2,000 requests arrive every second, and each needs one query.

```mermaid
flowchart TD
    U["2,000 requests per second"] --> S["Spring Boot: can do 10,000"]
    S --> D[("MySQL: can do only 1,000")]
    D --> W["The other 1,000 must wait"]
```

The database is the bottleneck. The whole system can finish only 1,000 requests per second.

**What if you add more Spring Boot servers?** They send even more queries to a database that is already full. It gets worse, not better.

**What if you fix the database?** Then something else becomes the narrowest part. There is always a next bottleneck. You stop when the system is fast enough for your users.

## The four usual suspects

### 1. The database

This is the most common one in normal web apps. "The database is slow" can mean several things:

- **Missing index.** MySQL reads every row to find one, like reading a whole book to find one word.
- **N+1 queries.** You load 100 orders with 1 query. Then Hibernate runs 100 more queries to load each order's user. That is 101 queries instead of 1 or 2.
- **Locks.** One request is changing a row, and the others wait for it.
- **Too few connections.** Suppose there are 10 connections and each query takes 200 ms. One connection can run 5 queries per second, so all 10 can run only **50 per second**.

### 2. The network

Network speed depends mostly on distance. These are rough numbers:

| Distance | Round trip |
| :--- | :--- |
| Inside one data centre | About 1 ms |
| Mumbai to Virginia, USA | About 200 ms |

Size matters too. A 5 MB reply takes seconds on a slow phone connection, even if MySQL answered in 2 ms.

### 3. Your own code

The usual mistake is doing things one after another when they could run together. Suppose a page needs 5 separate pieces of data, and each takes 80 ms:

- One after another: `5 × 80 = 400 ms`
- All at once: about **80 ms**, the time of the slowest one

This works only when the pieces do not depend on each other.

### 4. The disk

Reading from memory is far faster than reading from a disk. That is why databases keep popular data in memory, and why caches exist. You will meet caching soon.

## How to find the slow part

Never guess. Follow these steps:

1. **Measure the whole request.** Say it takes 1,200 ms.
2. **Split it into steps** and time each one.
3. **Look at the biggest number.**
4. **Fix that one thing.**
5. **Measure again** to prove it helped.

```mermaid
flowchart TD
    A["Request takes 1,200 ms"] --> B["Network: 100 ms"]
    A --> C["Java code: 50 ms"]
    A --> D["Database: 1,050 ms"]
    D --> E["Fix this one first"]
```

Imagine you made the Java code twice as fast. You would save 25 ms out of 1,200, and nobody would notice. If an index makes the query take 50 ms instead, you save 1,000 ms.

Then you go round the loop again:

```mermaid
flowchart TD
    M["Measure"] --> F["Find the biggest part"]
    F --> X["Fix only that"]
    X --> Q{"Fast enough?"}
    Q -->|"No"| M
    Q -->|"Yes"| S["Stop"]
```

## Spring Boot connection

Add `spring-boot-starter-actuator`. It records how long each request takes.

```properties
# Let us read the metrics (protect this in production)
management.endpoints.web.exposure.include=health,metrics
management.metrics.distribution.percentiles-histogram.http.server.requests=true

# While developing: print the SQL, so N+1 queries are easy to see
spring.jpa.show-sql=true

# The connection pool
spring.datasource.hikari.maximum-pool-size=20
spring.datasource.hikari.connection-timeout=3000
```

- `percentiles-histogram` records enough detail for a monitoring tool to work out p95 and p99.
- `show-sql` prints every query. If one page prints 101 lines, you have found an N+1 problem.
- `connection-timeout=3000` means a request waits at most 3 seconds for a connection, then fails with an error.

To run independent calls at the same time:

```java
CompletableFuture<Profile> profile =
        CompletableFuture.supplyAsync(() -> profileClient.get(id), executor);
CompletableFuture<List<Review>> reviews =
        CompletableFuture.supplyAsync(() -> reviewClient.getForUser(id), executor);

CompletableFuture.allOf(profile, reviews).join();
```

- Each `supplyAsync` starts one job on another thread.
- `executor` is your own group of threads, so slow calls do not use up threads that other code needs.
- `join` waits until both are finished.

## Real-world example

This is an illustrative story. An online shop's product page takes 900 ms. The team wants to buy more servers, but first they measure:

| Step | Time |
| :--- | :--- |
| Product details | 80 ms |
| Reviews | 700 ms |
| Everything else | 120 ms |

The reviews table has no index on `product_id`, so MySQL reads the whole table every time. They add one index, and reviews drop to 20 ms. The page now takes 220 ms, and they bought nothing.

## Trade-offs

| Fix | Good | Bad |
| :--- | :--- | :--- |
| Add an index | Cheap and very effective | Writes become a little slower |
| Run calls in parallel | Lower latency | More threads, harder to debug |
| Add a cache | Very fast reads | Data can be out of date |
| Add servers | Handles more users | Does not help a slow database |

**When should you stop?** When the page is fast enough for users. Making a 100 ms page 10 ms faster is rarely worth weeks of work.

## Confusion trap

### Mistake 1: "It is slow, so add more servers"
**Wrong idea:** More servers always make an app faster.
**Correct idea:** If the database is the bottleneck, more servers send it even more work. Find the bottleneck first.

### Mistake 2: "The average is 120 ms, so users are happy"
**Wrong idea:** A good average means everyone is having a good time.
**Correct idea:** The average hides slow requests. Check p95 and p99.

### Mistake 3: "The network is always slower than the disk"
**Wrong idea:** Any network call is slow.
**Correct idea:** It depends on distance. A nearby server may answer in under 1 ms, while one across the world may take 200 ms.

## Interview tip

**Question:** "An API is slow. How would you fix it?"

**A strong answer:**

> First, I would measure instead of guessing. I would look at p95 and p99, and check whether it is slow for everyone or only for some requests. Then I would break the request into network, application and database time, and look at the largest part. In a normal web app it is often the database, so I would check for missing indexes, N+1 queries and waiting for connections. I would fix that one thing and measure again.

**Follow-up questions:**

- "Why not just add servers?" It helps only if the servers are the bottleneck.
- "What is p99?" 99 out of 100 requests are faster than this number.
- "The database is fine, but it is still slow. What next?" Check calls to other services, the size of the reply and the distance to the user.

## Key takeaways

1. **Latency** is the time for one request. **Throughput** is how many finish per second.
2. The average hides slow requests. Use **p95** and **p99**.
3. A **bottleneck** is the narrowest part, and it limits the whole system.
4. Fixing anything other than the bottleneck changes almost nothing.
5. The database is the usual suspect: missing indexes, N+1 queries, locks or too few connections.
6. Run independent calls at the same time to cut waiting.
7. Always measure, fix one thing, and measure again.

## Quick check

### What is the difference between latency and throughput?
Latency is how long one request takes. Throughput is how many requests finish in a second.

### Nine requests take 50 ms and one takes 2,550 ms. Why is the average misleading?
The average is 300 ms, but no user waited 300 ms. It hides the one user who waited over 2 seconds.

### A server can handle 10,000 requests per second, and its database 1,000. What is the system's limit?
About 1,000 per second, if each request needs one query. The database is the bottleneck.

### There are 10 database connections and each query takes 200 ms. How many queries can run per second?
Each connection runs 5 per second, so 10 connections run 50 per second.

### What is an N+1 problem?
You run 1 query to get a list, then 1 more query for every item in it. A list of 100 items causes 101 queries.

### Five independent calls take 80 ms each. How long do they take one by one, and together?
One by one takes 400 ms. Together, they take about 80 ms.

## Next

**API Design.** You can now find what makes a request slow. Next, you will learn to design the requests themselves, so that they are clear, safe to repeat and never return a million rows by accident.
