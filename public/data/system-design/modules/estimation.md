## What and why

You now know many tools: load balancers, caches, CDNs, indexes, replicas, shards and consistent hashing. Now comes the question that decides everything: **which of them do we actually need?**

Suppose an interviewer says, "Design an app with 1 million users." Is that one server or one hundred? You cannot answer by feeling. You need some quick maths.

> **In one minute:** Estimation means using easy, rounded numbers to guess how much traffic, storage and network you need. You do not need the exact answer. You need to know whether it is 10, 1,000 or 100,000, because each leads to a different design.

Think of planning food for a wedding. You do not count every grain of rice. You say, "200 guests, about 100 grams each, so 20 kg." That is good enough to go shopping.

## The numbers to remember

You need only a few.

### Time

| Period | Exact | Round it to |
| :--- | :--- | :--- |
| One day | 86,400 seconds | 100,000 |
| One month | About 2.6 million seconds | 2.5 million |
| One year | About 31.5 million seconds | 30 million |

Rounding a day to 100,000 makes division easy: just remove five zeros. So 20,000,000 requests per day is about **200 per second**.

### Size

| Unit | About | Example |
| :--- | :--- | :--- |
| 1 KB | 1,000 bytes | A short post with its details |
| 1 MB | 1,000 KB | A photo |
| 1 GB | 1,000 MB | A film in normal quality |
| 1 TB | 1,000 GB | A laptop's disk |

### Bytes and bits

This one catches many people. Storage is measured in **bytes** (B). Network speed is measured in **bits** (b).

**1 byte = 8 bits.** So to send 100 megabytes per second, you need 800 megabits per second.

## The four questions

Every estimate answers the same four questions:

```mermaid
flowchart TD
    A["How many users per day?"] --> B["1. How many requests per second?"]
    B --> C["2. How many at the busiest time?"]
    A --> D["3. How much storage?"]
    A --> E["4. How much network?"]
    C --> F["Now choose the design"]
    D --> F
    E --> F
```

**QPS** means "queries per second". People use it for requests per second too.

## A full example

Let's design a small photo-sharing app. We begin by writing down our **assumptions**. In an interview, say them aloud, so the interviewer can correct you.

- 1,000,000 people use it every day.
- Each person makes 20 requests per day.
- 100,000 new posts are created per day.
- Each post has 1 KB of text and one photo of 500 KB.

### Step 1: Requests per second

- Requests per day: `1,000,000 × 20 = 20,000,000`
- Per second: `20,000,000 / 100,000 =` **200**

The exact answer is 231. For our purpose, 200 and 231 are the same.

### Step 2: The busiest time

People do not spread their visits evenly. Few of them are awake at 4 AM, and many are online at 8 PM. So we multiply the average, often by 3 to 5.

- Peak: `200 × 5 =` **1,000 requests per second**

**Always plan for the peak.** Systems do not fail on a quiet afternoon. They fail at the busiest moment.

### Step 3: Reads and writes

- New posts per second: `100,000 / 100,000 =` **1**
- Everything else is reading, so about **199** out of 200.

This app is **read-heavy**. That tells you what to focus on: a cache and a CDN, not sharding.

### Step 4: Storage

Keep small text and large files apart, because they go to different places.

| | Per day | Per year |
| :--- | :--- | :--- |
| Text | `100,000 × 1 KB = 100 MB` | About 37 GB |
| Photos | `100,000 × 500 KB = 50 GB` | About 18 TB |

For the database, double or triple the number to leave room for indexes and other overhead: `37 × 3 =` about **110 GB** per year. That fits on one machine. Every replica then needs the same amount again.

The photos need 18 TB per year. They should not be in MySQL at all. They belong in **object storage**, a service made for large files.

### Step 5: Network

Suppose each person looks at 20 photos per day:

- Photos per day: `1,000,000 × 20 = 20,000,000`
- Data per day: `20,000,000 × 500 KB = 10 TB`
- Per second: `10 TB / 100,000 = 100 MB per second`
- In bits: `100 × 8 =` **800 megabits per second**
- At the peak, 5 times more: **4 gigabits per second**

That is a lot for our own servers, so a CDN should send the photos.

## Turn numbers into a design

An estimate is useless if you stop at the number. Always finish with "**so we need**":

| Number | So we need |
| :--- | :--- |
| 1,000 requests per second at peak | 2 or 3 app servers and a load balancer |
| 199 of 200 requests are reads | A cache such as Redis |
| 1 write per second | One MySQL primary is plenty. No sharding |
| 18 TB of photos per year | Object storage |
| 4 Gbps of photos at peak | A CDN |

```mermaid
flowchart TD
    U["Users"] --> C["CDN sends the photos"]
    U --> L["Load balancer"]
    L --> S["3 Spring Boot servers"]
    S --> R["Redis"]
    S --> M[("1 MySQL and 1 replica")]
    C --> O["Object storage"]
```

Look at what is **missing**: shards, dozens of services and huge clusters. The maths told us we do not need them.

### How many servers?

Suppose testing shows that one server handles 500 requests per second.

- For the peak: `1,000 / 500 = 2` servers.
- If one fails, the other gets all 1,000 and falls over.
- So we run **3**. If one fails, two can still do the work.

This is often written as **N + 1**: what you need, plus one spare.

## A quick guide to choosing

```mermaid
flowchart TD
    A{"Is the peak above what one server can do?"} -->|"Yes"| B["Add servers and a load balancer"]
    A -->|"No"| C["Start with one, plus a spare"]
    B --> D{"Mostly reads?"}
    D -->|"Yes"| E["Cache, then replicas"]
    D -->|"No"| F{"Too many writes for one database?"}
    F -->|"Yes"| G["Consider sharding"]
    F -->|"No"| H["One primary is enough"]
```

## Spring Boot connection

How many requests can **your** server handle? Do not trust a number from the internet. It depends on your code, your queries and your machine.

Test it with a tool such as **k6** or **JMeter**. They pretend to be many users at once. Here is a small k6 test:

```javascript
import http from 'k6/http';

export const options = {
  vus: 100,          // 100 users at the same time
  duration: '1m',    // for one minute
};

export default function () {
  http.get('http://localhost:8080/api/v1/posts');
}
```

While it runs, watch these limits in your app:

```properties
server.tomcat.threads.max=200
spring.datasource.hikari.maximum-pool-size=20
management.endpoints.web.exposure.include=health,metrics
```

You can also estimate a limit yourself. With 20 database connections, and 10 ms per query:

- One connection: `1,000 / 10 = 100` queries per second.
- All 20: `20 × 100 =` **2,000 queries per second**, at best.

If each request runs 2 queries, the limit is about 1,000 requests per second.

**Test safely:** use a copy of your system, never the real one. And do not test a server that you do not own.

## Real-world example

Think of a food delivery app. The numbers are illustrative.

- 1 million orders per day.
- The average is `1,000,000 / 100,000 = 10` orders per second.

It sounds small. But people order at lunch and dinner, and very little in between. Suppose half of all orders arrive within 3 hours:

- `500,000 / 10,800 seconds =` about **46 per second**

That is nearly 5 times the average. On a festival evening it could be much more. If you plan for 10, the app fails exactly when everyone is hungry.

## Trade-offs

| | Quick estimate | Real test |
| :--- | :--- | :--- |
| Time | A few minutes | Hours or days |
| Accuracy | Roughly right | Much closer |
| Use it for | Interviews and first designs | Decisions about real money |

**When is an estimate enough?** When being wrong by 2 times would not change your design. If 1,000 or 2,000 requests both mean "three or four servers", you can move on.

## Confusion trap

### Mistake 1: "100 MB per second fits in a 100 Mbps connection"
**Wrong idea:** The numbers match, so it fits.
**Correct idea:** MB is megabytes and Mb is megabits. You need `100 × 8 = 800` Mbps.

### Mistake 2: "The average is 200, and one server does 300, so one is enough"
**Wrong idea:** Plan for the average.
**Correct idea:** At the peak there may be 1,000. One server would fail, and there would be no spare.

### Mistake 3: "I must calculate it exactly"
**Wrong idea:** Dividing by 86,400 gives a better design than dividing by 100,000.
**Correct idea:** Your assumptions are guesses anyway. Exact maths on guesses is still a guess. Round, and move on.

## Interview tip

**Question:** "Estimate the traffic and storage for this app."

**A strong answer:**

> Let me assume 1 million daily users with 20 requests each. That is 20 million a day, or about 200 per second. At the peak, I would plan for 5 times that, so 1,000. There are about 100,000 posts per day, or 1 write per second, so it is read-heavy. The text is around 100 MB per day, and the photos around 50 GB per day. So one MySQL primary is enough. I would put photos in object storage behind a CDN, and use Redis for reads.

Notice the order: assumptions, simple maths, and then a **decision**.

**Follow-up questions:**

- "What if it grows 100 times?" Multiply and look again. 100 writes per second is still fine for one database, but 100,000 reads per second needs a lot more caching.
- "Where did the 5 come from?" It is an assumption. Real traffic data would replace it.

## Key takeaways

1. Round a day to **100,000 seconds**, so dividing is easy.
2. Say your **assumptions** first.
3. Always plan for the **peak**, often 3 to 5 times the average.
4. Work out reads and writes separately. The ratio shapes the design.
5. Keep small text and large files apart.
6. **1 byte = 8 bits.** Do not mix them up.
7. Keep a spare server, so that one failure does not stop you.
8. Finish every number with "**so we need**".

## Quick check

### 50 million requests arrive per day. How many is that per second?
`50,000,000 / 100,000 = 500` per second on average.

### The average is 500 per second. What should you plan for?
The peak. With 3 to 5 times the average, that is 1,500 to 2,500 per second.

### You must send 50 MB per second. What connection speed do you need?
`50 × 8 = 400` megabits per second, plus some spare.

### 200,000 photos of 1 MB are uploaded per day. How much storage is needed per year?
200 GB per day. Over 365 days, that is about 73 TB.

### An app has 300 reads for every write, and 2 writes per second. Do you need sharding?
No. Two writes per second is easy for one database. Focus on caching the reads.

### You need 4 servers at the peak. How many should you run?
At least 5, so that the others can cope when one fails.

## Next

**Message Queues and Kafka.** You have finished Stage 1. So far, the user waits while every step is done. In Stage 2, you will learn how to do slow work later, so that the user gets an answer at once.
