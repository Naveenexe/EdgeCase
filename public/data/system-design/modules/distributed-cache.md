## What and why

In almost every design, we drew a box and wrote "Redis" into it. The box was fast, it never seemed to be full, and we moved on.

Now we open the box. In this last case study, you will design such a cache yourself. The question often sounds like this: "Design a distributed cache. Do not use Redis."

You already know more than you think. It brings together three lessons: **Distributed Caching**, **Consistent Hashing** and **Replication**.

> **In one minute:** One server keeps its data in a hash map, plus a list that shows what was used last. When memory is full, the oldest entry goes. For more data, we split the keys over many servers with consistent hashing. Each server has a copy that takes over if it fails.

Think of your desk. The books you use are within reach. The desk is small, so when a new book comes, the one you have not touched for the longest time goes back to the shelf.

## What must it do?

### Functional requirements

1. `GET key`: give me the value, or say that you do not have it.
2. `SET key value`: remember this, with an optional lifetime.
3. `DELETE key`: forget this.
4. If memory is full, make room automatically.

### Non-functional requirements

- **Very fast:** under 1 ms on the server, and about 1 to 2 ms with the network.
- **It can grow:** we can add servers while it is running.
- **It survives a crash:** if one server fails, the database must not be flooded.

**What may we give up?** A cache is only a copy. The truth is in the database. So we may lose a few entries, and an entry may be a little old. This freedom makes the whole design easier. Say it early in an interview.

## Estimation

Assumptions:

- We want to keep 1 TB of data in memory.
- At the busiest time, there are 1 million requests per second.
- One server has 64 GB of memory. We use 50 GB, and leave the rest for the operating system and for extra needs.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Servers for the data | 1,000 GB / 50 GB | **20 servers** |
| With one copy each | 20 × 2 | **40 servers** |
| Requests for each server | 1 million / 20 | **50,000 per second** |
| Entries of 1 KB | 1 TB / 1 KB | About **1 billion** |

**So we need:**

- The memory decides the number of servers, not the requests. 50,000 small requests per second are fine for one server.
- We must decide which of the 20 servers has a certain key.

## API design

Normally, a program talks to the cache through a small library, and not with HTTP. The commands are short:

```java
public interface Cache {
    Optional<byte[]> get(String key);
    void set(String key, byte[] value, Duration lifetime);
    void delete(String key);
}
```

**Why `byte[]` and not `Object`?** The cache does not need to understand the data. It only keeps bytes. The app turns its objects into bytes, for example with JSON.

**Why not HTTP?** HTTP headers can be larger than our small values. Redis and Memcached use their own short protocols, and keep connections open.

## Data model

One entry has these parts:

| Field | Example | Why |
| :--- | :--- | :--- |
| Key | `product:9012` | To find it |
| Value | Bytes | What the app wants |
| Expires at | 12:05:00 | When it becomes invalid |
| Previous and next | Two links | For the order of use, as you will see soon |

That is all. There are no tables, no joins and no hard disk.

## Simple design

One server with one hash map:

```mermaid
flowchart TD
    A["Shop app"] --> C["Cache server: one hash map"]
    A -.->|"If it is not there"| D[("MySQL")]
```

A hash map finds an entry in one step, no matter how many there are. We write this as **O(1)**. For a small shop, this is enough.

## What breaks as traffic grows

1. **Memory is full.** A hash map grows and grows, until the program crashes.
2. **Old entries stay.** Their time is over, but nobody removes them.
3. **1 TB does not fit** into one server.
4. **The server crashes.** Suddenly, all requests go to the database.
5. **One key is extremely popular.** Splitting does not help, because one key is always on one server.

We solve the first two inside one server, and the others with many servers.

## Final architecture

```mermaid
flowchart TD
    A["Shop app with cache library"] -->|"The library picks the server"| P1["Server 1"]
    A --> P2["Server 2"]
    A --> P3["... Server 20"]
    P1 -.->|"Copy"| R1["Replica 1"]
    P2 -.->|"Copy"| R2["Replica 2"]
    P3 -.->|"Copy"| R3["Replica 20"]
    M["Watcher"] -.->|"Who is alive?"| P1
```

- The **library** in the app knows which server has which keys. So there is no extra stop on the way.
- Each server has a **replica** on another machine.
- The **watcher** checks all servers. If one fails, it makes the replica the new primary and tells the apps. It must not be a single point of failure, so there are three or five watchers that vote. You know this from the Consensus lesson.

## Deep dive 1: inside one server

### Who has to leave?

Memory is full, and a new entry arrives. Which one do we remove?

The most common rule is **LRU**, "least recently used". Remove what nobody has used for the longest time. The idea behind it: what was used just now will probably be used again soon.

### How do we find it quickly?

**First idea:** save the time of the last use with each entry. To find the oldest, we look at all of them. With 50 million entries on each server, this takes far too long.

**Better:** keep all entries in a chain, ordered by use.

- The front is what was used last.
- The end is what has not been used for the longest time.

```mermaid
flowchart TD
    M["Hash map: finds any entry in one step"] --> A
    M --> B
    M --> C
    A["A: used just now"] <--> B["B: used a minute ago"]
    B <--> C["C: used an hour ago"]
    C --> X["Goes first when memory is full"]
```

- **GET B:** the map finds B. Take it out of the chain and put it at the front.
- **SET D:** put D at the front. If there is no room, remove the one at the end.

The chain is a **doubly linked list**. Each entry knows the one before and the one after it. So we can take out an entry in the middle by changing only a few links. Every step is O(1).

You may know this from coding practice. It is LeetCode question 146, "LRU Cache". Here you see what it is good for.

### The weak point of LRU

Every night, a report reads one million old products once. LRU puts all of them at the front, and the popular ones fall out at the end.

**LFU**, "least frequently used", counts **how often** something is used. A single visit is then not enough to push out a popular entry. Redis offers both, and you can choose.

### Entries whose time is over

An entry should live for 60 seconds. Who removes it after that? We use two ways together:

1. **When somebody asks.** Look at the time first. If it is over, remove the entry and say "not found".
2. **From time to time.** Some entries are never asked for again. So several times per second, take 20 random entries that have a lifetime, and remove the expired ones. If many of them were expired, repeat at once.

Why random and not all? Looking at 50 million entries would block the server for a long time. Samples keep the amount of old data small, at a tiny price.

It is like a fridge. You check the date when you take something out. And once a week, you look at a few things at the back.

### Many threads, one map

If two threads change the chain at the same time, it breaks. There are two well-known solutions:

- **Only one thread** works on the data. Nobody else can disturb it, and no locks are needed. Redis mainly works like this. It is fast enough, because everything is in memory.
- **Many small parts**, each with its own lock. Two threads wait only if they need the same part. Memcached uses many threads with fine locks.

One big lock around everything would be the worst choice. With 16 threads, 15 would wait.

## Deep dive 2: many servers

### Which server has this key?

**First idea:** `hash(key) % 20`. This works, until you add a server. With `% 21`, about **95% of all keys** suddenly belong to another server. The cache is practically empty, and the database gets everything at once.

**Better: consistent hashing.** Servers and keys are placed on a ring. A key belongs to the next server on the ring. If you add server 21, only about 1 of 21 keys moves. That is about **5%**.

Each server appears at many places on the ring, for example 100. These are the **virtual nodes**. They spread the keys evenly. If a server fails, its keys are shared among many others and not given to one neighbour.

**Redis Cluster** does it in a slightly different way. It has 16,384 fixed **slots**, and each server gets some of them. When a server is added, some slots move to it. The aim is the same: move as little as possible.

### When a server fails

```mermaid
sequenceDiagram
    participant A as App
    participant P as Server 7
    participant W as Watchers
    participant R as Replica 7
    A->>P: GET product:9012
    P--xA: No answer
    W->>P: Are you alive?
    P--xW: No answer, several times
    W->>R: You are the primary now
    W-->>A: Server 7 has a new address
    A->>R: GET product:9012
    R-->>A: Here it is
```

This takes some seconds. During this time, the app asks the database for these keys. That is 1 of 20, so about 5% of all requests.

**Primary and replica do not have exactly the same data.** The primary answers at once and sends the change to the replica afterwards. If it crashes in between, the last few changes are lost. For a cache, that is fine. Waiting for the replica each time would make every write slower.

But remember one danger: a lost **DELETE**. The old value is then still in the replica. A lifetime for every entry makes sure that it disappears sooner or later.

### The popular key

A new phone is on sale. 300,000 requests per second want `product:9012`, all on one server.

- **Keep it in each app for 1 or 2 seconds.** With 50 app servers, at most 50 requests per second reach the cache for a lifetime of one second. This is the best solution in most cases.
- **Spread it.** Store the value under `product:9012#1` to `#10`, and let each request choose one. When it changes, you must change all ten.

### Everybody misses at once

A popular entry expires. A thousand requests find nothing, and all of them ask the database. You know this as a **cache stampede**.

- Only the first one asks the database, and the others wait for its answer.
- Give lifetimes a random extra, such as 300 to 330 seconds. Then not everything expires in the same second.

```mermaid
flowchart TD
    A["1,000 requests, nothing in the cache"] --> B{"Is someone already loading it?"}
    B -->|"No: only the first"| C["Ask MySQL"]
    B -->|"Yes: the other 999"| D["Wait a moment"]
    C --> E["Save it in the cache"]
    E --> F["All 1,000 get the answer"]
    D --> F
```

## Failure handling

| What happens | What we do |
| :--- | :--- |
| One server fails | Its replica takes over |
| Server and replica fail together | These keys come from the database. Put the two in different buildings |
| The whole cache is down | Let only a limited number of requests through to the database |
| A server restarts empty | Fill it slowly, or let it copy the data from its replica first |
| The network splits | Two servers could both think that they are the primary. The watchers decide by majority |
| Somebody stores a value of 500 MB | Set a limit, such as 1 MB. One huge value blocks all others |

The third line is the most dangerous one. A database that is used to 5% of the traffic cannot take 100%. If you let everything through, it falls too. Then you have two problems.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: get, set, delete, lifetime. It is a cache and not a database |
| 5 to 10 min | Maths: 1 TB, so 20 servers and 20 copies |
| 10 to 22 min | One server: hash map, chain, expired entries |
| 22 to 35 min | Many servers: consistent hashing and replicas |
| 35 to 45 min | Popular keys, stampede and failures |

**Start with one server and finish it.** Many people jump to the ring at once, and then cannot explain how memory is freed.

## Spring Boot connection

Here is an LRU cache with a lifetime. It is for learning, so it has one simple lock:

```java
public class LruCache<K, V> {

    private record Entry<V>(V value, long expiresAtNanos) {}

    private final Map<K, Entry<V>> entries;

    public LruCache(int maxEntries) {
        this.entries = new LinkedHashMap<>(16, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<K, Entry<V>> eldest) {
                return size() > maxEntries;
            }
        };
    }

    public synchronized Optional<V> get(K key) {
        Entry<V> entry = entries.get(key);              // also moves it to the front
        if (entry == null) {
            return Optional.empty();
        }
        if (System.nanoTime() - entry.expiresAtNanos() >= 0) {
            entries.remove(key);                        // its time is over
            return Optional.empty();
        }
        return Optional.of(entry.value());
    }

    public synchronized void set(K key, V value, Duration lifetime) {
        entries.put(key, new Entry<>(value, System.nanoTime() + lifetime.toNanos()));
    }

    public synchronized void delete(K key) {
        entries.remove(key);
    }
}
```

- Java's `LinkedHashMap` is already a hash map with a chain. The `true` means: order by **use**, and not by insertion.
- `removeEldestEntry` is called after each `put`. If it returns `true`, the oldest entry leaves.
- Even `get` needs the lock, because it changes the chain.
- We use `nanoTime`, because the normal clock can jump when the computer corrects it.

In an interview, you may be asked to write the chain yourself. In a real project, do neither. Use **Caffeine** for a cache inside your app, and Redis for a shared one:

```java
@Bean
public CacheManager localCache() {
    CaffeineCacheManager manager = new CaffeineCacheManager("products");
    manager.setCaffeine(Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(Duration.ofSeconds(2)));
    return manager;
}
```

This is the small cache in front of the large one, which protects you from popular keys.

## Real-world example

**Redis** and **Memcached** are the two best-known systems, and both are open to read:

| | Redis | Memcached |
| :--- | :--- | :--- |
| Threads | One main thread for the data | Many |
| Kinds of data | Lists, sets, sorted sets and more | Only simple values |
| Copies | Built in | Not built in |
| Saving to disk | Possible | No |
| Splitting | Redis Cluster with 16,384 slots | The library in the app decides |

Redis does not keep an exact LRU order. It takes a few random entries and removes the oldest of them. This needs less memory and works almost as well. Our numbers above are assumptions for learning.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Data only in memory | Speed | It is gone after a crash without a copy |
| LRU | Easy, good in most cases | Weak when a report reads everything once |
| Copy to the replica afterwards | Fast writes | The last changes can be lost |
| The library picks the server | No extra stop | Every app needs an up-to-date list |
| One replica for each server | We survive one crash | Twice the cost |

**When should you build your own?** Almost never. Use Redis. But if you know how it works inside, you will understand its settings and its problems.

## Confusion trap

### Mistake 1: "To find the oldest entry, look at all of them"
**Wrong idea:** A loop over all entries is fine.
**Correct idea:** With 50 million entries, everything would stop. Keep a chain, and the oldest is always at the end.

### Mistake 2: "Use hash(key) % number of servers"
**Wrong idea:** It spreads the keys evenly, so it is good.
**Correct idea:** It does, until the number changes. Then almost all keys move. Use consistent hashing.

### Mistake 3: "More servers solve the problem of a popular key"
**Wrong idea:** 40 servers can take twice as much as 20.
**Correct idea:** One key is always on one server. Keep it in the apps for a second or two.

## Interview tip

**Question:** "How does your cache decide what to remove when it is full?"

**A strong answer:**

> I use LRU. A hash map finds every entry in one step, and a doubly linked list keeps the order of use. Each read moves the entry to the front. When memory is full, I remove the one at the end. All of this is O(1). Entries with a lifetime are checked when they are read, and a small job removes expired ones by taking random samples. If large reports push out popular entries, I would choose LFU.

**Follow-up questions:**

- "What happens if you add a server?" With consistent hashing, about 1 of 21 keys moves. They are missed once and then loaded again.
- "Can the cache and the database disagree?" Yes, for a short time. Delete the entry after each change, and give everything a lifetime.
- "How do you know that it works well?" Watch the hit rate, the removed entries, the memory and the slowest 1% of requests.

## Key takeaways

1. A cache is only a **copy**, so it may lose data. This makes it easier to build.
2. **Hash map and chain** together give LRU in O(1).
3. Remove expired entries **when they are read**, and with **random samples**.
4. The **memory** usually decides how many servers you need.
5. **Consistent hashing** moves only a few keys when a server is added.
6. A **replica** takes over after a crash. The last changes can be missing.
7. Keep very **popular keys** in the apps for a second or two.
8. If the whole cache fails, **protect the database** with a limit.

## Quick check

### Why does LRU need a hash map and a list?
The map finds an entry in one step. The list shows which one has not been used for the longest time.

### We have 600 GB of data, and each server can hold 50 GB. How many servers do we need with one replica each?
`600 / 50 = 12` primaries, and with replicas 24 servers.

### An entry has expired, but nobody asks for it. Who removes it?
The job that checks random samples several times per second.

### What happens with hash(key) % 20 when you add a server?
About 95% of the keys belong to another server, so the cache is practically empty.

### Why is it fine to copy changes to the replica a little later?
If some are lost, the app reads them from the database again. The truth is always there.

### Which problem cannot be solved by adding servers?
One extremely popular key, because it is always on one server.

## Next

**Docker.** You have finished the case studies. The last stage is about running your systems for real. It starts with an old problem: "But it works on my computer."
