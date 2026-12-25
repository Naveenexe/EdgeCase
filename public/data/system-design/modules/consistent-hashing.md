## What and why

In the last lesson, **Sharding**, we split our data across several servers. To choose a server for each key, we used this rule:

`server = hash(key) % N`

Here, `N` is the number of servers. A **hash** is a function that turns any text into a number. The same text always gives the same number.

This rule works well until the number of servers changes. Then almost every key gets a new server.

> **In one minute:** Consistent hashing places servers and keys on a circle. Each key belongs to the next server clockwise. When you add or remove a server, only a small part of the keys move.

**Our system so far:** a load balancer, several Spring Boot servers, a cache, and a database split into shards. **The unsolved problem:** how do we add one more cache server or shard without disturbing everything?

## The problem: one new server moves almost everything

Suppose we have 3 cache servers: S0, S1 and S2. Let's look at 12 keys. To keep the maths easy, their hashes are 0 to 11.

Now traffic grows, so we add a fourth server. The rule changes from `% 3` to `% 4`:

| Hash | With 3 servers | With 4 servers | Moved? |
| :--- | :--- | :--- | :--- |
| 0, 1, 2 | S0, S1, S2 | S0, S1, S2 | No |
| 3 | S0 | S3 | Yes |
| 4 | S1 | S0 | Yes |
| 5 | S2 | S1 | Yes |
| 6 | S0 | S2 | Yes |
| 7 | S1 | S3 | Yes |
| 8 | S2 | S0 | Yes |
| 9 | S0 | S1 | Yes |
| 10 | S1 | S2 | Yes |
| 11 | S2 | S3 | Yes |

Nine of the 12 keys moved. That is **75%**. It gets worse with more servers: going from 10 to 11 moves about 91% of the keys.

### Why is that so bad?

Think about what happens in a cache:

1. We add a server because the system is busy.
2. 75% of the keys now point to a different server.
3. That server does not have the data yet. This is called a **cache miss**.
4. Every miss goes to MySQL.
5. MySQL suddenly gets far more queries than normal, and may crash.

```mermaid
flowchart TD
    A["Add 1 cache server"] --> B["75% of keys point to a new server"]
    B --> C["Those servers do not have the data"]
    C --> D["Requests go to MySQL instead"]
    D --> E["MySQL is overloaded"]
```

We added a server to help, and it made things worse. With database shards, it is just as painful: most of the data has to be copied between servers.

## The idea: put everything on a circle

Imagine a big round table with seats numbered 0 to 359. Three waiters stand around it, at 0, 120 and 240. Each guest is served by the **next waiter clockwise**.

Now a fourth waiter comes and stands at 60. Who gets a new waiter? Only the guests between 0 and 60. Everyone else keeps the same one.

That is consistent hashing. The table is called the **hash ring**, the waiters are servers, and the guests are keys.

### How it works, step by step

1. Take a circle of numbers. Real systems use a huge range, such as 0 to 4,294,967,295. We will use 0 to 359.
2. Hash each server's name. That gives its place on the circle.
3. Hash each key. That gives its place on the same circle.
4. From the key, walk clockwise. The first server you reach owns the key.
5. If you pass the end, continue from 0. It is a circle.

### A small example

| Server | Position |
| :--- | :--- |
| A | 100 |
| B | 220 |
| C | 340 |

| Key | Position | Next server clockwise |
| :--- | :--- | :--- |
| user:1 | 50 | A (100) |
| user:2 | 150 | B (220) |
| user:3 | 300 | C (340) |
| user:4 | 350 | A (we pass the end and start again) |

```mermaid
flowchart TD
    A["Server A at 100"] -->|"keys 101 to 220"| B["Server B at 220"]
    B -->|"keys 221 to 340"| C["Server C at 340"]
    C -->|"past 0, up to 100"| A
```

Each arrow shows the keys owned by the server it points to.

### What if we add a server?

Server D joins at position 160. It takes the keys from 101 to 160, which used to belong to B. So `user:2` at 150 moves to D. All the other keys stay where they are.

### What if a server crashes?

Server B stops working. Its keys walk on to the next server, which is C. Keys on A and C do not move.

**The rule to remember:** with `N` servers after the change, adding one moves only about `1/N` of the keys. Going from 3 to 4 servers moves about 25%, not 75%.

## A new problem: the servers get unequal work

The hash decides where a server lands, so the gaps will not be equal. Suppose we get this:

| Server | Position | Share of the circle |
| :--- | :--- | :--- |
| A | 10 | 315 of 360 (about 87%) |
| B | 35 | 25 of 360 (about 7%) |
| C | 55 | 20 of 360 (about 6%) |

Server A does almost all the work. There is a second problem too: when a server crashes, **all** of its keys go to one neighbour. That neighbour may then crash as well.

### The fix: virtual nodes

Instead of placing each server on the circle once, we place it many times, often 100 or more. Each place is called a **virtual node**, or vnode. They all point back to the same real server.

```mermaid
flowchart TD
    A["Real server A"] --> A1["A1"]
    A --> A2["A2"]
    A --> A3["A3"]
    B["Real server B"] --> B1["B1"]
    B --> B2["B2"]
    B --> B3["B3"]
    A1 --> R["All mixed together around the ring"]
    A2 --> R
    A3 --> R
    B1 --> R
    B2 --> R
    B3 --> R
```

Think of dealing cards. If each player gets one card, one player may get lucky. If each player gets 100 cards, the totals come out nearly equal.

Virtual nodes help in three ways:

- **Fair work:** each server gets many small parts of the circle, so the shares even out.
- **Safer crashes:** a failed server's keys are spread across many servers, not just one.
- **Different sizes:** a server that is twice as powerful can get twice as many vnodes.

**What does it cost?** A longer list of positions to store and search. That is usually a small price.

## How is Redis Cluster different?

Many people think Redis Cluster uses a hash ring. It does not. It uses **hash slots**, which is a similar idea.

1. There are always exactly **16,384 slots**.
2. Each key goes to a slot: `slot = CRC16(key) % 16384`. CRC16 is a hash function.
3. Each server owns some of the slots.
4. When you add a server, you move some slots to it.

The number of slots never changes, so a key's slot never changes. Only the owner of the slot can change.

| | Hash ring | Redis hash slots |
| :--- | :--- | :--- |
| How a key finds its server | Next server clockwise | Slot number, then the owner of that slot |
| Who decides who owns what | The hash | You or a tool assign the slots |
| Used by | Cassandra, many Memcached clients | Redis Cluster |

## Spring Boot connection

You will rarely write a hash ring yourself. Your cache or database client does it for you. But a small version shows how little code the idea needs:

```java
public class HashRing {

    private static final int VNODES = 100;
    private final TreeMap<Long, String> ring = new TreeMap<>();

    public void addServer(String server) {
        for (int i = 0; i < VNODES; i++) {
            ring.put(hash(server + "#" + i), server);
        }
    }

    public String findServer(String key) {
        Map.Entry<Long, String> next = ring.ceilingEntry(hash(key));
        return next != null ? next.getValue() : ring.firstEntry().getValue();
    }

    private long hash(String text) {
        CRC32 crc = new CRC32();
        crc.update(text.getBytes(StandardCharsets.UTF_8));
        return crc.getValue();
    }
}
```

What each part does:

- `TreeMap` keeps the positions sorted, so finding the next one is fast.
- `addServer` places the server on the ring 100 times, as `A#0`, `A#1` and so on.
- `ceilingEntry` finds the first position at or after the key. This is the walk clockwise.
- If nothing comes after the key, `firstEntry` goes back to the start of the circle.
- `CRC32` keeps the example short. Real libraries use a hash that spreads values more evenly.

With Redis Cluster, you only list some of the servers. The client learns which one owns each slot:

```properties
spring.data.redis.cluster.nodes=redis1:6379,redis2:6379,redis3:6379
```

## Real-world example

- **Amazon Dynamo:** Amazon published a paper about this database in 2007. It describes consistent hashing with virtual nodes, so machines can join and leave without moving most of the data.
- **Apache Cassandra:** it places data on a ring. The setting `num_tokens` controls how many vnodes each server has.
- **Memcached clients:** many use a ring method called Ketama. The Memcached servers do not know about each other, so the client chooses the server.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Few keys move when servers change | Harder to understand than `% N` |
| Work is shared fairly when you use vnodes | Every client must know the same list of servers |
| Finding a server is fast | One very popular key still goes to one server |

**When to use it:** for caches and databases spread over servers that may be added, removed or crash.

**When not to:** if the number of servers never changes, `% N` is fine and easier.

**Alternative:** fixed hash slots, as in Redis Cluster. They give you more control over who owns what, but something has to keep track of the owners.

## Confusion trap

### Mistake 1: "No keys move when I add a server"
**Wrong idea:** Consistent hashing means nothing moves.
**Correct idea:** A few keys must move, or the new server would have no work. The point is that only about `1/N` of them move.

### Mistake 2: "It fixes the problem of one very popular key"
**Wrong idea:** Virtual nodes spread the traffic of a viral post across all the servers.
**Correct idea:** One key always has one position, so it always goes to one server. To fix a popular key, keep copies of it on several servers or in each app's memory.

### Mistake 3: "Redis Cluster uses a hash ring"
**Wrong idea:** Every distributed cache works the same way.
**Correct idea:** Redis Cluster uses 16,384 fixed slots. The goal is the same, but the method is different.

## Interview tip

**Question:** "We are going from 4 cache servers to 5. Why not use `hash(key) % N`?"

**A strong answer:**

> With `% N`, going from 4 to 5 servers moves about 80% of the keys. Those requests would miss the cache and hit the database all at once. With consistent hashing, servers and keys sit on a ring, and each key belongs to the next server clockwise. Only about 20% of the keys move. I would add virtual nodes so the work is shared evenly, and so a failed server's keys are spread across the others.

**Follow-up questions:**

- "Why virtual nodes?" With only one position each, some servers get much more work than others.
- "What about a very popular key?" Consistent hashing does not help. Keep extra copies of that key.
- "How do you find the server quickly?" Store the positions in sorted order and use binary search. In Java, a `TreeMap` does this.

## Key takeaways

1. With `hash(key) % N`, changing the number of servers moves most of the keys.
2. In a cache, that causes a wave of misses that can overload the database.
3. Consistent hashing puts servers and keys on a circle. Each key belongs to the **next server clockwise**.
4. Adding a server moves only about `1/N` of the keys.
5. **Virtual nodes** share the work fairly and spread out the keys of a failed server.
6. Redis Cluster uses **16,384 hash slots** instead of a ring.
7. A single popular key still goes to a single server.

## Quick check

### Why is `hash(key) % N` a problem when N changes?
The result of `% N` changes for most keys, so they point to different servers. Going from 3 to 4 servers moves about 75% of them.

### On the ring, how do you find the server for a key?
Hash the key to get its position, then walk clockwise. The first server you reach owns the key. If you pass the end, continue from 0.

### Servers are at 100, 220 and 340. Which one owns a key at 230?
The server at 340, because it is the first one clockwise from 230.

### And which one owns a key at 345?
The server at 100. There is no server after 345, so you go past the end and start again from 0.

### Why do we use virtual nodes?
They give each server many small parts of the circle. The work is shared more evenly, and a failed server's keys go to many servers instead of one.

### A single post gets 50,000 reads per second. Will consistent hashing spread them out?
No. The post is one key, so every read goes to the same server. You need extra copies of that key.

## Next

**Back-of-the-Envelope Estimation.** You now know how to split data across servers. But how many servers do you need? Next, you will learn quick maths to answer that in a few minutes.
