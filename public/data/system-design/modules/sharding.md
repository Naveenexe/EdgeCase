## What and why

In the last lesson, we added replicas. Each one holds a **full copy** of the data, so we can answer more reads. But two problems remain:

1. **Too many writes.** Every write still goes to one primary.
2. **Too much data.** Every server must hold everything. If the data grows to 20 TB, each server needs 20 TB.

> **In one minute:** Sharding splits the data between several databases, so each holds only a part. It lets you handle more writes and more data. It also makes many normal things harder, so use it only when nothing else is enough.

Think of a library that is too big for one building. You open three. Books by authors A to H go in the first, I to P in the second, and Q to Z in the third. Each building is smaller and less crowded. But now you must know which building to visit.

Each part is called a **shard**.

## Replication or sharding?

These two are easy to mix up:

| | Replication | Sharding |
| :--- | :--- | :--- |
| What each server holds | All the data | Only a part of it |
| Helps with | Reads, and surviving a crash | Writes, and very large data |
| Compare it to | Copies of the same book | Different books in different buildings |

Large systems use both. The data is split into shards, and each shard has its own replicas:

```mermaid
flowchart TD
    A["App"] --> S0[("Shard 0: users 0, 3, 6...")]
    A --> S1[("Shard 1: users 1, 4, 7...")]
    A --> S2[("Shard 2: users 2, 5, 8...")]
    S0 --> R0[("Copy of shard 0")]
    S1 --> R1[("Copy of shard 1")]
    S2 --> R2[("Copy of shard 2")]
```

If shard 1 fails and its copy cannot take over, a third of the users are affected. The others can still use the app.

## How do you decide where a row goes?

You choose a column, called the **shard key**, and a rule. Suppose the key is `user_id`. There are three common rules.

### 1. By range

| Shard | Users |
| :--- | :--- |
| 0 | 1 to 1,000,000 |
| 1 | 1,000,001 to 2,000,000 |
| 2 | 2,000,001 to 3,000,000 |

- **Good:** easy to understand. Finding users 500 to 800 needs only one shard.
- **Bad:** new users all land on the last shard, and new users are often the most active. One shard is very busy while the others rest. This is called a **hot shard**.

### 2. By hash

`shard = hash(user_id) % 3`

A hash turns the ID into a number that looks random, so users are spread out.

- **Good:** the work is shared evenly.
- **Bad:** users 500 to 800 are now spread over all the shards. And if you go from 3 shards to 4, most users have to move.

### 3. By a lookup table

A small table says where each customer lives: "Customer 77 is on shard 2".

- **Good:** very flexible. You can give one huge customer a shard of their own.
- **Bad:** every request needs a lookup first, and if the table is not available, nothing works. So it must be cached and copied.

| Rule | Even spread | Search by range | Easy to move data |
| :--- | :--- | :--- | :--- |
| Range | Often not | Yes | Medium |
| Hash | Yes | No | Hard |
| Lookup table | You decide | Depends | Yes |

## Choosing the shard key

This is the most important decision, because it is very painful to change later. A good key has three qualities:

1. **Many different values.** `user_id` has millions. `country` may have only a few that matter, and most users may live in one.
2. **An even spread.** No single value should hold a large part of the data.
3. **It appears in most queries.** This is the one people forget.

Why does the third matter? Suppose orders are split by `user_id`:

- "Show the orders of user 42" goes to **one** shard. Fast.
- "Show the 100 newest orders in the shop" must ask **every** shard, then combine the answers. Slow.

```mermaid
flowchart TD
    Q1["Orders of user 42"] --> A["Ask 1 shard"]
    Q2["100 newest orders in the shop"] --> B["Ask shard 0"]
    Q2 --> C["Ask shard 1"]
    Q2 --> D["Ask shard 2"]
    B --> M["Combine and sort"]
    C --> M
    D --> M
```

Asking every shard and combining the answers is called **scatter-gather**. It is as slow as the slowest shard. A few such queries are fine, but if most of your queries are like this, you chose the wrong key.

### The celebrity problem

Even a good key can fail. If one user has 50 million followers, the shard that holds them gets far more work than the others. Common fixes are caching that user's data, or giving them a shard of their own.

## What becomes harder

Sharding is not free. Things that were easy in one database stop working:

| Before | After sharding | What people do |
| :--- | :--- | :--- |
| `JOIN` any two tables | Rows may be on different servers | Keep related data on the same shard |
| One transaction for everything | A normal transaction covers one shard only | Design so that most changes stay in one shard |
| `AUTO_INCREMENT` gives unique IDs | Two shards both create order 500 | Use a special ID generator |
| One `ALTER TABLE` | Run it on every shard | Automate it |

The first fix deserves an example. If both `users` and `orders` are split by `user_id`, then user 42 and all of their orders are on the same shard. Joins and transactions for one user still work.

You will learn the other fixes in later lessons, called **ID Generation** and **Distributed Transactions**.

## Try everything else first

Sharding should be close to last on your list:

```mermaid
flowchart TD
    A["The database is struggling"] --> B["1. Add indexes, fix slow queries"]
    B --> C["2. Add a cache"]
    C --> D["3. Use a bigger machine"]
    D --> E["4. Add read replicas"]
    E --> F["5. Move old data elsewhere"]
    F --> G["6. Shard"]
```

Each step is easier than the next one. A single modern database server can be surprisingly powerful, and many successful companies never need to shard.

## Spring Boot connection

Here is a small version of how an app can pick a shard. First, remember the chosen shard for the current request:

```java
public final class ShardContext {

    private static final ThreadLocal<String> CURRENT = new ThreadLocal<>();

    public static void set(String shard) { CURRENT.set(shard); }
    public static String get() { return CURRENT.get(); }
    public static void clear() { CURRENT.remove(); }

    private ShardContext() { }
}
```

A `ThreadLocal` is a variable with a separate value for each thread. So two requests running at the same time do not mix up their shards.

Then use it before asking the database:

```java
public List<Order> findOrders(long userId) {
    int shard = Math.floorMod(Long.hashCode(userId), SHARD_COUNT);
    ShardContext.set("shard_" + shard);
    try {
        return orderRepository.findByUserId(userId);
    } finally {
        ShardContext.clear();
    }
}
```

- `floorMod` always gives 0 or more. Java's normal `%` can give a negative number.
- An `AbstractRoutingDataSource`, which you saw in the last lesson, reads `ShardContext` and chooses the database.
- `finally` always clears the value. Tomcat uses its threads again and again, so a value left behind could send the **next** user to the wrong shard.
- Do not call this inside a transaction that is already open. The connection was chosen when that transaction started.

In real projects, teams usually use a ready-made tool, such as **Vitess** or **Apache ShardingSphere**, or a database that does this by itself.

## Real-world example

**Instagram's** engineers have written publicly about how they split their PostgreSQL data. They made several thousand **logical shards**, spread over a much smaller number of real servers. When they need more servers, they move some logical shards, and users do not have to be sorted again.

They also put the shard number **inside** each photo's ID. So when someone opens a photo, the app can read the ID and know which shard to ask.

**The idea to remember:** create many small shards from the start, even if they share a few machines. Growing then means moving whole shards.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Handles many more writes | Joins and transactions become hard |
| Data can grow past one machine | Much more to run and monitor |
| A failure affects only some users | A bad shard key is very hard to fix |

**When to use it:** one primary cannot keep up with the writes, or the data is too big for one machine, and you have already tried the easier steps.

**When not to:** because the system "might be big one day".

**Alternative:** a database that splits data by itself, such as Cassandra, DynamoDB or CockroachDB. It hides much of the work, but has its own rules to learn.

## Confusion trap

### Mistake 1: "We have 1 million rows, so it is time to shard"
**Wrong idea:** A million rows is a lot.
**Correct idea:** With good indexes, one server can handle many millions of rows. Look at the load and the size, not only the number of rows.

### Mistake 2: "Sharding and replication are the same thing"
**Wrong idea:** Both mean several databases.
**Correct idea:** Replicas hold the **same** data. Shards hold **different** data.

### Mistake 3: "`@Transactional` still protects everything"
**Wrong idea:** A transfer between two users is safe as before.
**Correct idea:** If the users are on different shards, one normal transaction cannot cover both.

## Interview tip

**Question:** "How would you shard an orders table?"

**A strong answer:**

> First, I would confirm that we need it, after indexes, caching, replicas and a bigger machine. Then I would look at the queries. Most of them are "show my orders", so I would use user_id as the shard key and spread users by hash. All of a user's orders are then on one shard. A search across all orders would have to ask every shard, so I would send those to a separate search or reporting system. I would also need IDs that are unique across shards.

**Follow-up questions:**

- "What if one user is huge?" Cache their data, or move them to their own shard.
- "How do you add a shard later?" With `hash % N`, most rows move. Use many logical shards or consistent hashing.
- "Why not use the date as the key?" All of today's writes would go to one shard.

## Key takeaways

1. **Sharding** splits data so that each database holds a part.
2. **Replication** helps with reads. Sharding helps with writes and size.
3. You can split by **range**, by **hash** or with a **lookup table**.
4. A good **shard key** has many values, spreads evenly and appears in most queries.
5. Asking every shard is called **scatter-gather**, and it is slow.
6. Joins, transactions and automatic IDs become harder.
7. Try indexes, caching, a bigger machine and replicas first.

## Quick check

### What is the main difference between a replica and a shard?
A replica holds all of the data. A shard holds only a part of it.

### Why can splitting by range create a hot shard?
New users get the highest IDs, so they all land on the last shard. New users are often the most active.

### Orders are split by `user_id`. Why is "the newest 100 orders in the shop" slow?
Those orders can be on any shard. The app must ask all of them and combine the answers.

### Why does `AUTO_INCREMENT` cause trouble?
Each shard counts by itself, so two shards can create the same ID.

### Why is `country` a poor shard key?
There are few values, and most users may live in one country. One shard would get most of the work.

### What should you try before sharding?
Indexes, better queries, a cache, a bigger machine and read replicas.

## Next

**Consistent Hashing.** We saw that going from 3 shards to 4 moves most of the data. Next, you will learn a clever way to add a server while moving only a small part.
