## What and why

In the last lesson, indexes made our queries fast. But we still have **one** MySQL server, and that gives us two problems:

1. **It can fail.** If it stops, every user sees errors, no matter how many Spring Boot servers we have.
2. **It can get crowded.** Even fast queries add up when there are enough of them.

> **In one minute:** Replication keeps full copies of a database on several servers. One server takes all the writes. The copies help with reads, and one of them can take over if the main server fails. The copies may be slightly behind.

Think of a teacher writing on a whiteboard while students copy it into their notebooks. If you missed something, you can read a friend's notebook instead of asking the teacher. But a student who writes slowly may be one line behind.

**Our system so far:** a CDN, a load balancer, several Spring Boot servers, Redis and one MySQL with good indexes.

## One primary, several replicas

| Role | What it does |
| :--- | :--- |
| **Primary** | Takes all the writes: `INSERT`, `UPDATE` and `DELETE` |
| **Replica** | Keeps a full copy and answers reads: `SELECT` |

You may also see the older names **master** and **slave**.

```mermaid
flowchart TD
    A["Spring Boot servers"] -->|"Writes"| P[("Primary")]
    P -->|"Copies changes"| R1[("Replica 1")]
    P -->|"Copies changes"| R2[("Replica 2")]
    A -->|"Reads"| R1
    A -->|"Reads"| R2
```

This fits most apps, because people read far more than they write. You may look at 100 posts and write one.

### How do changes get copied?

1. The app changes a user's name on the primary.
2. The primary saves it, and also writes the change in a list called the **binary log**, or **binlog**. Think of it as a diary of everything that changed.
3. Each replica reads the diary.
4. Each replica makes the same change to its own copy, in the same order.

### Does it make writes faster?

No. This surprises many people. **Every write still goes to the primary**, and every replica must repeat it. Replicas help with reads, not with writes.

They also do not double your reading power perfectly. Each replica spends part of its time copying changes.

## The catch: replicas can be behind

Copying takes time. It is often only a few milliseconds, but it can be seconds when the system is busy. This delay is called **replication lag**.

It causes a very common bug:

```mermaid
sequenceDiagram
    participant U as User
    participant P as Primary
    participant R as Replica
    U->>P: Change my name to Asha
    P-->>U: Saved
    U->>R: Show my profile
    R-->>U: Old name
    Note over U: Did it fail?
    P->>R: Copy the change
    U->>R: Show my profile
    R-->>U: Asha
```

The user saved a new name and still sees the old one. Nothing was lost, but it looks broken.

### How to fix it

The goal is called **read your own writes**: people must always see their own changes. There are a few ways:

- **Read from the primary after a change.** For a few seconds after a user saves something, send that user's reads to the primary.
- **Always use the primary for important reads**, such as payment status.
- **Use what you already have.** The app just sent the new name, so it can show that instead of asking again.

For other people, a small delay is usually fine. Nobody notices if your friend sees your new photo one second later.

## Should the primary wait for the replicas?

When the primary saves something, it has a choice.

### Asynchronous: do not wait

The primary tells the user "saved" at once, and copies the change a moment later. This is the default in MySQL.

- **Good:** writes are fast. A slow replica does not hold anyone up.
- **Bad:** if the primary dies before copying, the last few changes may be **lost**.

### Synchronous: wait

The primary says "saved" only after a replica has the change too.

- **Good:** a crash does not lose saved data.
- **Bad:** every write is slower. If the replica stops answering, writes may stop too.

### Semi-synchronous: a middle way

The primary waits until at least **one** replica has received the change, but does not wait for all of them. It is safer than not waiting, and faster than waiting for everyone.

| | Speed of writes | Risk of losing data |
| :--- | :--- | :--- |
| Asynchronous | Fast | Small, but real |
| Semi-synchronous | Medium | Very small |
| Synchronous | Slow | Lowest |

## When the primary fails

This is the second big reason to have replicas. If the primary dies, a replica takes its place. This is called **failover**.

1. The system notices that the primary is not answering.
2. It waits a little, to be sure it is not just a short network problem.
3. It chooses the replica that is most up to date.
4. That replica becomes the new primary.
5. The app sends its writes there.

```mermaid
flowchart TD
    A["Primary stops answering"] --> B["Check again to be sure"]
    B --> C["Choose the most up-to-date replica"]
    C --> D["Make it the new primary"]
    D --> E["Send writes to it"]
```

During this time, usually some seconds to a few minutes, writes fail. Reads can continue.

### The danger: two primaries

Suppose the old primary was not dead. Only its network was broken. Now it comes back and still thinks it is in charge. Two servers accept writes, and their data starts to differ. This is called **split brain**.

Good systems prevent it by making sure the old primary is shut out before the new one starts.

## Replicas are not backups

Read this section twice. It saves companies.

Someone runs this by mistake, without a `WHERE`:

```sql
DELETE FROM orders;
```

The primary deletes everything. Then each replica faithfully copies the change, and deletes everything too. A second later, all your copies are empty.

- A **replica** protects you when a **machine** fails.
- A **backup** protects you when a **person or a bug** makes a mistake.

You need both. A backup is a saved copy from an earlier time, kept somewhere else. And test that you can restore it, because a backup you cannot restore is worth nothing.

## Spring Boot connection

Many people think this sends reads to a replica:

```java
@Transactional(readOnly = true)
public UserDto getUser(Long id) { ... }
```

**By itself, it does not.** Spring Boot knows about one database connection by default. You must set up the choice yourself.

First, write a class that picks a database for each transaction:

```java
public class RoutingDataSource extends AbstractRoutingDataSource {

    @Override
    protected Object determineCurrentLookupKey() {
        return TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ? "replica"
                : "primary";
    }
}
```

This says: if the transaction is read-only, use the replica. Otherwise, use the primary.

Then connect it to your two databases:

```java
@Bean
@Primary
public DataSource dataSource(@Qualifier("primaryDs") DataSource primary,
                             @Qualifier("replicaDs") DataSource replica) {
    RoutingDataSource routing = new RoutingDataSource();
    routing.setTargetDataSources(Map.of("primary", primary, "replica", replica));
    routing.setDefaultTargetDataSource(primary);
    routing.afterPropertiesSet();
    return new LazyConnectionDataSourceProxy(routing);
}
```

**Why the last line?** Spring may take a connection before it knows whether the transaction is read-only. `LazyConnectionDataSourceProxy` waits until the first query, so the right database is chosen.

You also need to define `primaryDs` and `replicaDs` with their own addresses.

## Real-world example

Think of a news website. This is an illustrative case. For every article written, thousands of people read it.

- One primary takes new articles and comments.
- Three replicas answer the readers.
- Reports for the business team run on a fourth replica, so a heavy report never slows the site down.

If a new comment appears two seconds late for other readers, nobody minds. The person who wrote it should see it at once.

Cloud databases, such as Amazon RDS, can create replicas and do failover for you.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| More room for reads | Replicas can show old data |
| The system survives a crash | Writes are not faster |
| Reports do not slow down users | More servers to pay for and watch |

**When to use it:** you have many more reads than writes, or you cannot accept long downtime.

**What to try first:** indexes and a cache. They are cheaper and may be enough.

**When it is not enough:** when there are too many **writes**, or too much data for one machine. That is the next lesson.

## Confusion trap

### Mistake 1: "`readOnly = true` sends reads to a replica"
**Wrong idea:** The annotation is enough.
**Correct idea:** You must set up routing. Without it, everything still goes to one database.

### Mistake 2: "We have two replicas, so we do not need backups"
**Wrong idea:** Copies are backups.
**Correct idea:** A wrong `DELETE` is copied too, within seconds. Keep separate backups.

### Mistake 3: "Four replicas let us write four times as much"
**Wrong idea:** More database servers means more of everything.
**Correct idea:** All writes go through one primary. Replicas add reading power only.

## Interview tip

**Question:** "Your database has too many reads. How do you scale it?"

**A strong answer:**

> First, I would check indexes and add a cache. If that is not enough, I would add read replicas. All writes go to the primary, and it copies its changes to the replicas, which answer most reads. The copies can be slightly behind, so a user who has just changed something should read from the primary for a short time. Replicas also give us failover. I would still keep backups, because replicas copy mistakes as well.

**Follow-up questions:**

- "What is replication lag?" The delay before a change appears on a replica.
- "Synchronous or asynchronous?" Asynchronous for speed, semi-synchronous when losing data is not acceptable.
- "What if you have too many writes?" Replication does not help. Consider sharding.

## Key takeaways

1. **Replication** keeps full copies of a database on several servers.
2. The **primary** takes all the writes. **Replicas** answer reads.
3. Copies can be behind. This is **replication lag**.
4. Make sure users can always see their own changes.
5. **Asynchronous** copying is fast. **Synchronous** copying is safer but slower.
6. In a **failover**, a replica becomes the new primary.
7. Replicas are **not** backups. You need both.
8. Replication does not help with too many writes.

## Quick check

### Which server takes the writes?
The primary. The replicas copy its changes and answer reads.

### A user changes their name and still sees the old one. What happened?
Their read went to a replica that had not copied the change yet. This is replication lag.

### How can you fix that for the user?
Send that user's reads to the primary for a few seconds after a change, or show the value they just sent.

### Someone deletes a table by mistake. Will a replica save you?
No. The replica copies the deletion too. You need a backup.

### Do replicas make writes faster?
No. Every write still goes to one primary, and each replica must repeat it.

### What is failover?
When the primary fails, a replica is made the new primary, so the system can continue.

## Next

**Sharding.** Replicas gave us more room for reads. But what if there are too many writes, or the data no longer fits on one machine? Next, you will learn how to split the data itself.
