## What and why

This is your first complete design. You already know all the parts, and now you will put them together.

A URL shortener turns a long link into a short one:

- Long: `https://myshop.com/products/phones?id=981&ref=summer-sale&color=blue`
- Short: `https://sho.rt/a9Km2Qp`

When someone opens the short link, they are sent to the long one. People use this in text messages, on posters and on social media, where space is limited.

> **In one minute:** Save each long link with a short code. When someone opens the code, look up the long link and send the browser there. Links are opened far more often than they are created, so a cache does most of the work.

Think of a cloakroom again. You hand over a coat and get a small numbered ticket. Later, the number is enough to find the coat.

**How to read a case study:** we go through the same steps as in an interview. First we ask what is needed, then we do the maths, then we draw a simple design. Only then do we improve it.

## What must it do?

### Functional requirements

These are the things that users can do:

1. Create a short link from a long one.
2. Open a short link and arrive at the long one.
3. Choose an own code, such as `sho.rt/summer`.
4. Set a date after which the link stops working.
5. See how often a link was opened.

### Non-functional requirements

These describe how well it must work:

- **Fast:** opening a link should add less than about 50 ms on our side.
- **Always available:** if we are down, every link on every poster is dead.
- **Unique:** two long links must never share a code.
- **Not easy to guess:** people should not find other links by counting up.

Now look at the CAP question from Stage 2. If something breaks, is an old answer better than an error? For opening links, yes. A link almost never changes, so we prefer availability.

## Estimation

These are assumptions. In an interview, say them aloud.

- 10 million new links per month.
- Each link is opened 100 times on average.

| What | Calculation | Result |
| :--- | :--- | :--- |
| New links | 10 million / 2.5 million seconds | **4 per second** |
| Opened links | 4 × 100 | **400 per second** |
| At the busiest time | 400 × 5 | **2,000 per second** |
| Links after 5 years | 10 million × 60 months | **600 million** |
| Storage | 600 million × 500 bytes | **300 GB** |

**So we need:**

- Very few writes. One MySQL primary can easily handle 4 per second.
- Many reads. This calls for a cache.
- 300 GB fits on one machine. We do not need sharding.

That last point surprises many people. They hear "600 million rows" and shout "sharding". The maths says no.

## API design

**Create a link:**

```http
POST /api/v1/links
Content-Type: application/json

{
  "longUrl": "https://myshop.com/products/phones?id=981",
  "customCode": null,
  "expiresAt": "2027-01-01T00:00:00Z"
}
```

```http
HTTP/1.1 201 Created

{
  "code": "a9Km2Qp",
  "shortUrl": "https://sho.rt/a9Km2Qp"
}
```

If someone wants a code that is already taken, we answer 409 Conflict.

**Open a link:**

```http
GET /a9Km2Qp

HTTP/1.1 302 Found
Location: https://myshop.com/products/phones?id=981
```

A code that begins with 3 tells the browser to go somewhere else. The `Location` header says where.

**See the numbers:** `GET /api/v1/links/a9Km2Qp/stats`

## Data model

One table is enough for the links:

```sql
CREATE TABLE links (
    id         BIGINT PRIMARY KEY,
    code       VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    long_url   VARCHAR(2048) NOT NULL,
    user_id    BIGINT NOT NULL,
    expires_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL,
    UNIQUE KEY uk_code (code)
);
```

Two details matter here:

- `UNIQUE` on the code. The database itself makes sure that no code exists twice.
- `ascii_bin` makes MySQL see `a9K` and `A9k` as different. By default, MySQL often ignores the difference between capital and small letters. Our codes would then clash.

## Simple design

```mermaid
flowchart TD
    U["User"] --> A["Spring Boot"]
    A --> D[("MySQL")]
```

- **Create:** make a code, save the row and return the short link.
- **Open:** find the row by its code and answer 302.

With an index on `code`, this takes a few milliseconds. For a small project, this design is **finished**. Always say that in an interview, and then ask what breaks when it grows.

## What breaks as traffic grows

1. **Popular links hit MySQL again and again.** A famous person shares one link, and the database answers the same question thousands of times.
2. **One server is a single point of failure.** When it stops, every link is dead.
3. **Counting clicks is slow.** If every visit runs `UPDATE links SET clicks = clicks + 1`, all visitors of a popular link wait for the same row.
4. **People try codes that do not exist.** These are never in the cache, so each one reaches MySQL.

## Final architecture

```mermaid
flowchart TD
    U["User"] --> LB["Load balancer"]
    LB --> A["Spring Boot: several copies"]
    A --> R["Redis: popular links"]
    R -.->|"Not found"| D[("MySQL and a replica")]
    A --> K["Kafka: clicks"]
    K --> W["Click worker"]
    W --> S[("Click statistics")]
```

- Several **stateless** servers stand behind the load balancer.
- **Redis** answers most requests. MySQL is asked only when Redis does not know the code.
- A **replica** takes over if the primary fails.
- Clicks go to **Kafka**, and a worker counts them later.

Here is what happens when somebody opens a link:

```mermaid
sequenceDiagram
    participant U as User
    participant A as Spring Boot
    participant R as Redis
    participant D as MySQL
    participant K as Kafka
    U->>A: GET /a9Km2Qp
    A->>R: Do you know a9Km2Qp?
    alt Yes
        R-->>A: Long link
    else No
        A->>D: Find a9Km2Qp
        D-->>A: Long link
        A->>R: Remember it for a day
    end
    A->>K: One click (do not wait)
    A-->>U: 302, go to the long link
```

## Deep dive 1: creating the code

This is the part that interviewers like most.

### Which characters?

We use `0-9`, `a-z` and `A-Z`. That is `10 + 26 + 26 = 62` characters, so it is called **Base62**. All of them are safe in a link.

### How long?

Each extra character multiplies the number of codes by 62:

| Length | Possible codes |
| :--- | :--- |
| 5 | 916 million |
| 6 | 57 billion |
| 7 | 3.5 trillion |

We need 600 million in 5 years. Six would be enough, and seven leaves a lot of room.

### Three ways to make a code

**Way 1: hash the long link and take 7 characters.**

- **Good:** easy.
- **Bad:** two different links can give the same 7 characters. This is called a **collision**. You must check for it and try again.

**Way 2: a random code.**

- **Good:** hard to guess.
- **Bad:** collisions are possible here too, but rare. The `UNIQUE` rule catches them, and you try again.

**Way 3: a number, written in Base62.**

Give each link a unique number and write it with 62 characters instead of 10. For example, 125 is `2 × 62 + 1`, so its code is `21`.

- **Good:** there are never collisions, because each number is used once.
- **Bad:** codes follow each other. After `21` comes `22`, so anybody can look through all links.

Several servers can create numbers without asking each other all the time. Each one takes a block of 1,000 numbers, as you learned in the ID lesson.

To hide the order, we mix the number before we write it. The mixing must be reversible, so that two numbers never give the same result:

```mermaid
flowchart TD
    A["Number: 1000042"] --> B["Mix it"]
    B --> C["A number that looks random"]
    C --> D["Write it in Base62"]
    D --> E["Fill up to 7 characters"]
```

**Be honest about this:** mixing stops people from counting up, but it is not real protection. A clever person could find the pattern. If a link must be secret, use a long random code, or ask for a login.

**Which one would I choose?** Way 3 for large systems. For a smaller one, way 2 is easier and works very well.

## Deep dive 2: 301 or 302?

Both send the browser to another address. The difference is what the browser remembers:

| | 301: moved forever | 302: moved for now |
| :--- | :--- | :--- |
| Browser | May remember it and skip us next time | Asks us each time |
| Load on us | Lower | Higher |
| Counting clicks | We miss some | We see almost all |
| Changing or stopping a link | Hard, browsers have the old one | Works at once |

```mermaid
flowchart TD
    A["A visitor opens the link again"] --> B{"What did we answer last time?"}
    B -->|"301"| C["The browser goes straight there"]
    C --> D["We do not see this click"]
    B -->|"302"| E["The browser asks us again"]
    E --> F["We count it and check the expiry"]
```

We want to count clicks and stop expired links, so we choose **302**. If neither mattered to you, 301 would save a lot of traffic.

### Counting without slowing anyone down

The user should not wait for our statistics. So we send a small message, "a9Km2Qp was opened", and answer immediately.

A worker collects many clicks and writes them together. Instead of 5,000 updates, it writes one: "add 5,000".

If Kafka has a problem, we may lose some clicks. That is acceptable. A lost click is much better than a link that does not work.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Redis is down | Read from MySQL, with a limit so that it is not overloaded |
| MySQL primary fails | The replica takes over. Links in Redis work all the time |
| Kafka is down | Open links anyway. Some clicks are lost |
| Someone tries millions of wrong codes | Remember "does not exist" in Redis for 1 minute. Limit requests per IP |
| One link is extremely popular | Keep it in each server's own memory for some seconds |
| Someone creates links to dangerous sites | Check links against a list of known bad sites, and allow only `http` and `https` |

The last one is often forgotten. Criminals like short links, because they hide where a link leads.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Ask questions: own codes? Expiry? Statistics? |
| 5 to 10 min | Maths: 4 writes and 400 reads per second, 300 GB |
| 10 to 20 min | API, table and the simple design |
| 20 to 35 min | Cache and Kafka, then explain how codes are made |
| 35 to 45 min | Failures, and what you would improve next |

**Say this early:** "It has 100 times more reads than writes, so I will focus on making reads fast." It shows that you use the numbers.

## Spring Boot connection

Making the code:

```java
@Component
public class CodeMaker {

    private static final String CHARS =
            "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private static final long MAX = 3_521_614_606_208L;   // 62 to the power of 7
    private static final long MIX = 1_000_003L;           // shares no factor with 62

    public String make(long id) {
        long number = (id * MIX) % MAX;
        char[] code = new char[7];
        for (int i = 6; i >= 0; i--) {
            code[i] = CHARS.charAt((int) (number % 62));
            number /= 62;
        }
        return new String(code);
    }
}
```

- `id` must be smaller than `MAX`. With 600 million links, we are far below it.
- Because `MIX` and 62 share no common factor, two different IDs never give the same result.
- The loop takes one character at a time, from right to left.

Opening a link:

```java
@RestController
public class RedirectController {

    private final LinkService links;
    private final ClickPublisher clicks;

    public RedirectController(LinkService links, ClickPublisher clicks) {
        this.links = links;
        this.clicks = clicks;
    }

    @GetMapping("/{code:[a-zA-Z0-9-]{4,16}}")
    public ResponseEntity<Void> open(@PathVariable String code) {
        return links.findActive(code)
                .map(longUrl -> {
                    clicks.publish(code);
                    return ResponseEntity.status(HttpStatus.FOUND)
                            .location(URI.create(longUrl))
                            .<Void>build();
                })
                .orElse(ResponseEntity.notFound().build());
    }
}
```

- The pattern in `@GetMapping` accepts only normal codes. Strange requests never reach our service.
- `findActive` looks in Redis first and then in MySQL. It returns nothing if the link has expired.
- `clicks.publish` must catch its own errors, so that a problem with Kafka never stops a visitor.

**A detail with expiry:** suppose a link expires in 10 minutes. If Redis keeps it for a day, it works too long. So use the shorter of the two times, or save the expiry date with the link and check it every time.

## Real-world example

**Bitly** and **TinyURL** are well-known services of this kind. Our design is an illustration built from standard parts. It is not a description of how these companies do it.

You will find the same idea inside other products. Text messages from delivery companies, for example, often use short links of their own.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| 302 instead of 301 | Exact numbers, control over links | More traffic for us |
| Counting through Kafka | Fast answers | Numbers are a few seconds late |
| Numbers in Base62 | No collisions | We need unique IDs |
| MySQL without sharding | A simple system | We must check again if we grow 50 times |

Would a key-value database such as DynamoDB also work? Yes, very well. We always search by one key. MySQL is fine at this size, and you already know it.

## Confusion trap

### Mistake 1: "Check whether the code is free, then save it"
**Wrong idea:** First `SELECT`, then `INSERT`.
**Correct idea:** Two servers can check at the same moment, and both see "free". Let the `UNIQUE` rule decide, and try again if it fails.

### Mistake 2: "600 million rows need sharding"
**Wrong idea:** Big numbers always need many databases.
**Correct idea:** 300 GB and 4 writes per second fit on one server. Look at the maths first.

### Mistake 3: "301 is the correct code, because the link never changes"
**Wrong idea:** Permanent sounds right.
**Correct idea:** Browsers remember a 301. You could not count all clicks, and stopping a link would not work for everyone.

## Interview tip

**Question:** "How do you create short codes that are unique?"

**A strong answer:**

> I would give each link a unique number and write it in Base62. Seven characters give about 3.5 trillion codes, far more than we need. Each server takes a block of numbers, so they do not have to ask a central place every time. There are no collisions, because no number is used twice. To stop people from counting through the links, I mix the number with a reversible step first. The database also has a unique rule as a safety net.

**Follow-up questions:**

- "What if two people shorten the same link?" Give each their own code. They may want separate statistics and expiry dates.
- "What if a server crashes with unused numbers?" They are lost, and that is fine.
- "How would you handle 100 times more traffic?" 40,000 reads per second is work for a Redis Cluster. 400 writes per second is still fine for one primary, but the storage would then need sharding by code.

## Key takeaways

1. Start with requirements and maths. They decide the design.
2. This system has about 100 reads for every write, so a **cache** is the key part.
3. Seven **Base62** characters give 3.5 trillion codes.
4. A unique number in Base62 never collides. Mix it to hide the order.
5. A **unique rule** in the database is always your safety net.
6. **302** lets you count clicks and stop links. **301** saves traffic.
7. Count clicks through a queue, so that nobody has to wait.
8. Do not shard before the numbers demand it.

## Quick check

### Why do we need a cache but no sharding?
There are many reads, up to 2,000 per second, but only 4 writes per second and 300 GB of data.

### What is Base62?
A way to write numbers with 62 characters: digits, small letters and capital letters.

### Why do we choose 302 and not 301?
With 302, the browser asks us each time. So we can count clicks and stop expired links.

### What is wrong with adding 1 to a counter in MySQL on every visit?
All visitors of a popular link would wait for the same row. A queue and a worker avoid that.

### Why do we mix the number before making the code?
Otherwise the codes would follow each other, and anyone could look through all links by counting.

### Someone asks for millions of codes that do not exist. How do you protect MySQL?
Remember "does not exist" in Redis for a short time, and limit requests from each address.

## Next

**Rate Limiter.** We said several times, "limit the number of requests". Next, you will design the system that does exactly that, and does it for every request without slowing anyone down.
