## What and why

In the last lesson, a small job sent waiting messages from the outbox. Now think about another job: at 2 AM, send every customer their monthly bill.

Our app runs on 3 servers. All three have the same code, so all three start the job at 2 AM. Every customer gets **three** bills.

We need exactly one server to do it. The other two should stand by, in case the first one fails. That one server is called the **leader**.

> **In one minute:** Servers choose a leader by voting. A leader needs votes from more than half of them, so there can never be two winners in one election. Reaching such an agreement, even when some servers fail, is called consensus.

You have already met leaders: the primary in database replication is one. In this lesson, we look at how the choice is made safely.

## The easy idea that fails

Here is a simple rule: "If you do not hear from the leader for 5 seconds, become the leader yourself."

Now suppose the network breaks in the middle of the group. Nobody has crashed:

- Server 1 is the leader and still works.
- Server 3 cannot hear server 1, so it thinks server 1 is dead. It makes itself the leader.

Now there are two leaders, and both send bills. This is called **split brain**. You met it briefly in the Replication lesson.

**The real problem:** a server cannot tell the difference between "the leader is dead" and "I cannot hear the leader".

## The answer: more than half must agree

Let the servers vote. To win, a server needs votes from **more than half** of the whole group. This is called a **majority**, or a **quorum**.

In a group of 5, a majority is 3. Suppose the network splits the group into 2 and 3 servers:

```mermaid
flowchart TD
    N["5 servers, the network breaks"] --> A["Side A: 2 servers"]
    N --> B["Side B: 3 servers"]
    A --> A1["2 votes: not enough, no leader"]
    B --> B1["3 votes: a leader is chosen"]
```

Two groups cannot both have more than half. So there can never be two winners of the same election. That is the main idea of this lesson.

### How many servers should vote?

| Servers | Majority | How many can fail? |
| :--- | :--- | :--- |
| 1 | 1 | 0 |
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |
| 6 | 4 | 2 |
| 7 | 4 | 3 |

Look at 3 and 4. Both survive only **one** failure. The fourth server costs money and adds no safety. That is why these groups normally have an odd number: 3 or 5.

## How Raft chooses a leader

**Raft** is a popular set of rules for this. It was designed to be easier to understand than an older one, called **Paxos**.

Each server has one of three roles:

- **Follower:** listens to the leader.
- **Candidate:** wants to become the leader, and asks for votes.
- **Leader:** in charge.

```mermaid
stateDiagram-v2
    [*] --> Follower
    Follower --> Candidate: No news from the leader
    Candidate --> Leader: Got more than half of the votes
    Candidate --> Follower: Someone else won
    Leader --> Follower: Sees a newer term
```

Raft counts elections with a number called a **term**. Think of it like "the 5th government". A higher number is always newer.

### An election, step by step

Suppose there are 5 servers, and server 1 leads in term 4.

1. Server 1 sends a short "I am alive" message all the time. This is a **heartbeat**.
2. Server 1 crashes, and the heartbeats stop.
3. Each follower waits for a **random** time, such as 150 to 300 milliseconds.
4. Server 3 happens to finish waiting first. It starts term 5, votes for itself and asks the others.
5. Each server gives only **one** vote per term. Servers 2 and 4 say yes.
6. Server 3 has 3 votes of 5, so it is the leader. It starts sending heartbeats.

**Why a random time?** If everyone waited equally long, they would all become candidates together, and each would vote for itself. Nobody would win.

**What if the old leader comes back?** Server 1 still thinks it leads in term 4. It hears about term 5, sees that it is out of date, and becomes a follower.

### Saving data safely

The leader also keeps the data the same on all servers:

1. A client sends a change to the leader.
2. The leader writes it in its log and sends it to the followers.
3. When **more than half** have written it down, the change counts as saved.
4. The leader tells the client, "Done."

If the leader now crashes, at least one server in any majority has the change. Raft allows only a server with an up-to-date log to win, so saved data is not lost.

## The sleeping leader

There is one more danger. A leader often holds a **lease**, which means "you are in charge for the next 10 seconds". You must renew it before it ends.

Now imagine this:

1. Server 1 has the lease.
2. Its Java program freezes for 15 seconds, for example during a long garbage collection.
3. The lease ends, and server 2 becomes the leader.
4. Server 1 wakes up. It does not know that time has passed, and it writes old data over the new data.

Server 1 checked the lease **before** it froze, so its own check does not help.

### The fix: fencing tokens

Every new leader gets a higher number, called a **fencing token**. The storage remembers the highest number it has seen, and refuses anything lower.

```mermaid
sequenceDiagram
    participant A as Server 1 (token 33)
    participant B as Server 2 (token 34)
    participant S as Storage
    Note over A: Frozen for 15 seconds
    B->>S: Write with token 34
    S-->>B: Saved
    Note over A: Wakes up
    A->>S: Write with token 33
    S-->>A: Refused, 33 is too old
```

Think of a queue ticket at a clinic. If they are already serving number 34, a person who shows up with 33 and wants to go in must take a new ticket.

## Do not build this yourself

Consensus is famous for being hard to get right. Use a tool that has been tested for years:

| Tool | Used for |
| :--- | :--- |
| **etcd** | Holds the state of Kubernetes. Uses Raft |
| **ZooKeeper** | An older tool for the same kind of work |
| **Kafka (KRaft)** | Kafka manages itself with its own version of Raft |

Many apps need even less. If you only want one server to run a nightly job, a lock in your existing database is enough.

## Spring Boot connection

**ShedLock** is a small library for exactly this problem. It uses a table in your database as the lock.

The table:

```sql
CREATE TABLE shedlock (
    name       VARCHAR(64)  NOT NULL PRIMARY KEY,
    lock_until TIMESTAMP(3) NOT NULL,
    locked_at  TIMESTAMP(3) NOT NULL,
    locked_by  VARCHAR(255) NOT NULL
);
```

The setup needs the `shedlock-spring` and `shedlock-provider-jdbc-template` libraries:

```java
@Configuration
@EnableScheduling
@EnableSchedulerLock(defaultLockAtMostFor = "PT10M")
public class SchedulerConfig {

    @Bean
    public LockProvider lockProvider(DataSource dataSource) {
        return new JdbcTemplateLockProvider(dataSource);
    }
}
```

The job:

```java
@Component
public class BillingJob {

    private final BillingService billing;

    public BillingJob(BillingService billing) {
        this.billing = billing;
    }

    @Scheduled(cron = "0 0 2 * * *")   // every day at 2 AM
    @SchedulerLock(name = "sendBills", lockAtLeastFor = "PT1M", lockAtMostFor = "PT30M")
    public void sendBills() {
        billing.sendAllUnsentBills();
    }
}
```

- At 2 AM, all three servers try to take the lock. The database lets only one succeed. The others skip the job.
- `lockAtMostFor` frees the lock after 30 minutes, in case the server crashes. It must be longer than the job ever takes. Otherwise a second server could start the job while the first is still running.
- `lockAtLeastFor` holds the lock for at least 1 minute. This helps if the servers' clocks differ slightly.

**Still make the job safe to repeat.** `sendAllUnsentBills` should skip bills that were already sent. A lock lowers the risk of doing it twice, but does not remove it completely.

## Real-world example

**Kubernetes** keeps all its important information in **etcd**: which programs should run, and on which machine. If etcd had two leaders with different answers, the whole cluster would be in chaos.

So etcd uses Raft, usually with 3 or 5 servers:

- With 3 servers, one can fail, and everything continues.
- If two fail, etcd **stops accepting changes**. Programs that already run keep running, but nothing new can be started.

It prefers to stop rather than risk being wrong. In CAP words, etcd is CP.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| One clear leader | Every change waits for more than half |
| Survives some failures | Stops if more than half are down |
| Saved data is not lost | Slow if the servers are far apart |

**When to use it:** small but very important information, such as who the leader is, settings and locks.

**When not to:** for millions of likes or messages per second. Each change needs an agreement, which would be too slow in a single group.

## Confusion trap

### Mistake 1: "4 servers are safer than 3"
**Wrong idea:** More servers always survive more failures.
**Correct idea:** 3 and 4 both survive only one failure. Go from 3 to 5.

### Mistake 2: "The lock has a time limit, so only one server can write"
**Wrong idea:** When the lease ends, the old leader stops.
**Correct idea:** A frozen server may not notice that its time is over. Use fencing tokens, or make the work safe to repeat.

### Mistake 3: "Let's use Raft for all of our data"
**Wrong idea:** It is the safest, so use it everywhere.
**Correct idea:** Use it through a trusted tool, for small and important data. Normal data belongs in a normal database.

## Interview tip

**Question:** "A nightly job runs on three servers. How do you make sure it runs only once?"

**A strong answer:**

> I would use a shared lock. All servers try to take it, and only one succeeds. For a normal app, a lock row in the database is enough, for example with ShedLock. The lock needs a time limit, so that a crashed server does not hold it forever. A server can freeze and wake up after its limit, so I would also make the job safe to repeat, by marking each bill as sent. If I needed a permanent leader, I would use a tool such as etcd or ZooKeeper instead of writing my own.

**Follow-up questions:**

- "Why more than half?" Two groups cannot both have more than half, so there are never two winners.
- "Why an odd number?" An even number costs one more server and survives no more failures.
- "What is a fencing token?" A number that goes up with each new leader. The storage refuses older numbers.

## Key takeaways

1. A **leader** is the one server that does a job. The others stand by.
2. A server cannot tell a dead leader from a broken network.
3. A leader needs votes from **more than half** of the group. This prevents **split brain**.
4. Use an **odd** number: 3 survive one failure, and 5 survive two.
5. **Raft** uses heartbeats, terms and random waiting times.
6. A change is saved when more than half have written it.
7. **Fencing tokens** stop an old leader that wakes up late.
8. Use a tested tool. For a nightly job, a database lock is enough.

## Quick check

### Why can two groups not both choose a leader in the same election?
A leader needs more than half of the votes, and two groups cannot both have more than half.

### How many failures can a group of 5 survive?
Two. The other three are still a majority.

### Why is a group of 4 not better than a group of 3?
Both survive only one failure. With 4, a majority is 3, so losing two stops the group.

### Why does Raft use random waiting times?
So that one server starts asking for votes first. If all started together, they might split the votes.

### What does a fencing token protect against?
An old leader that was frozen, wakes up late and tries to write. The storage sees the lower number and refuses.

## Next

**Unique ID Generation.** Our servers can now agree on a leader. But asking for agreement for every new order would be slow. Next, you will learn how many servers can create unique IDs without asking each other.
