## What and why

In the last lesson, we learned that copies of data can disagree. A system must sometimes choose between correct data and always answering.

But "correct" or "old" is too simple. Think about these two cases:

- **You** post a photo, open your profile, and it is not there. That feels broken.
- **Your friend** sees the photo two seconds later than you. Nobody even notices.

The delay is the same, but one is a problem and the other is not. We need better words to describe what users should see.

> **In one minute:** A consistency model is a promise about what people see after data changes. A strong promise is safe but slow. A weak promise is fast but can surprise users. In between, there are promises that fix the most annoying surprises at a low cost.

**Our system so far:** a primary database with replicas that may be slightly behind.

## The five promises

From the strictest to the loosest:

| Promise | In plain words |
| :--- | :--- |
| **Strong** | After a change, everybody sees it at once |
| **Causal** | A reply is never seen before the question |
| **Read your own writes** | You always see your own changes |
| **Monotonic reads** | You never go back in time |
| **Eventual** | Everybody will see it at some point |

The three in the middle are different promises, not steps on a ladder. A system can offer one of them or several together.

### 1. Strong consistency

The system behaves as if there were only **one** copy. As soon as a change is saved, every reader sees it.

- **Example:** the last seat on a flight. Once it is sold, nobody else may see it as free.
- **Good:** easy to understand, no surprises.
- **Bad:** slower, because servers must check with each other. During a network problem, some requests fail.

### 2. Eventual consistency

If people stop changing the data, all copies become the same **after some time**. Until then, different people may see different things.

- **Example:** the number of views on a video.
- **Good:** fast, and it keeps working when servers cannot talk.
- **Bad:** there is no promise about **how long** it takes. It is usually short, but it is not guaranteed.

### 3. Read your own writes

You always see your own changes, even if other people have to wait.

- **Example:** you change your profile name. You must see the new one immediately.
- **Without it:** you think that saving failed, and you click again.

### 4. Monotonic reads

"Monotonic" means it only moves in one direction. Once you have seen something, you never see an older version.

Suppose replica 1 is up to date, and replica 2 is behind:

```mermaid
sequenceDiagram
    participant U as User
    participant R1 as Replica 1 (up to date)
    participant R2 as Replica 2 (behind)
    U->>R1: Show the comments
    R1-->>U: 5 comments
    U->>R2: Refresh
    R2-->>U: 4 comments
    Note over U: Where did the comment go?
```

Seeing 4 and then 5 comments is normal. Seeing 5 and then 4 looks like a bug.

**The fix:** send each user to the same replica every time.

### 5. Causal consistency

If one thing caused another, everybody sees them in the right order.

- **Example:** Asha asks, "Did you pass the exam?" Ravi replies, "Yes!" Nobody should see "Yes!" without the question above it.
- Things that have nothing to do with each other may appear in any order.

## Quorums: how to choose the strength

Some databases, such as Cassandra, let you decide how strict each request is. They use three numbers:

| Letter | Meaning |
| :--- | :--- |
| **N** | How many copies exist |
| **W** | How many copies must confirm a **write** |
| **R** | How many copies are asked on a **read** |

The rule is short:

> If **W + R > N**, every read touches at least one copy that has the newest write.

### Why does it work?

Suppose there are 3 copies, and `W = 2` and `R = 2`.

1. A write is confirmed by copies 1 and 2. Copy 3 is still old.
2. A read asks two copies. Whichever two you pick, at least one of them is copy 1 or 2.
3. The reader compares the versions and takes the newest.

```mermaid
flowchart TD
    W["Write: saved on 1 and 2"] --> C1["Copy 1: new"]
    W --> C2["Copy 2: new"]
    C3["Copy 3: old"]
    R["Read: asks 2 and 3"] --> C2
    R --> C3
    C2 --> X["Take the newest version"]
    C3 --> X
```

Copy 2 is in both groups. This overlap is the whole trick.

Think of a school with 3 teachers. If you tell 2 of them that you are absent, then anyone who asks any 2 teachers will hear about it.

### Common choices with N = 3

| W | R | W + R | Result |
| :--- | :--- | :--- | :--- |
| 2 | 2 | 4 | Overlap. A good balance |
| 3 | 1 | 4 | Overlap. Fast reads, slow writes |
| 1 | 3 | 4 | Overlap. Fast writes, slow reads |
| 1 | 1 | 2 | **No overlap.** Fastest, but reads may be old |

There is a price. With `W = 3`, one broken server stops all writes. With `W = 2`, one can fail and writes still work.

## Which one should you choose?

Start from the user, not from the database. Ask what would annoy or harm them:

```mermaid
flowchart TD
    A{"Can old data cost money or cause harm?"}
    A -->|"Yes"| S["Strong"]
    A -->|"No"| B{"Did this user just change it?"}
    B -->|"Yes"| R["Read your own writes"]
    B -->|"No"| C{"Is it a conversation?"}
    C -->|"Yes"| K["Causal"]
    C -->|"No"| E["Eventual is fine"]
```

One product can use several of them:

| Feature | Promise |
| :--- | :--- |
| Buy the last seat | Strong |
| Edit my profile | Read your own writes |
| Chat messages | Causal |
| Scroll through comments | Monotonic reads |
| Count views | Eventual |

## Spring Boot connection

The most useful one to build yourself is **read your own writes**. When a user saves something, we remember it for 5 seconds. During that time, their reads go to the primary:

```java
@Service
public class ProfileService {

    private final ProfileWriter writer;           // @Transactional, uses the primary
    private final ProfileReader reader;
    private final StringRedisTemplate redis;

    public ProfileService(ProfileWriter writer, ProfileReader reader,
                          StringRedisTemplate redis) {
        this.writer = writer;
        this.reader = reader;
        this.redis = redis;
    }

    public void changeBio(long userId, String bio) {
        writer.saveBio(userId, bio);
        // Remember for 5 seconds that this user has just changed something
        redis.opsForValue().set("recent-write:" + userId, "1", Duration.ofSeconds(5));
    }

    public ProfileDto getProfile(long viewerId, long profileId) {
        boolean ownProfile = viewerId == profileId;
        boolean changedRecently =
                Boolean.TRUE.equals(redis.hasKey("recent-write:" + viewerId));

        return ownProfile && changedRecently
                ? reader.fromPrimary(profileId)
                : reader.fromReplica(profileId);
    }
}
```

- `ProfileWriter` and `ProfileReader` are our own classes. `fromPrimary` uses a normal transaction, and `fromReplica` uses a read-only one. The routing from the Replication lesson then picks the right database.
- The key disappears by itself after 5 seconds.
- 5 seconds is a guess. It must be longer than your usual replication lag. If the lag can be longer, watch it and set an alert.

**An even easier way:** after saving, return the new profile in the reply, and let the page show it. Then no second read is needed.

## Real-world example

Think about a cinema booking app. This is an illustrative design.

1. **Film descriptions:** eventual. An old description hurts nobody.
2. **The seat map while browsing:** eventual. It may be a few seconds old, because the real check comes later.
3. **The moment you click "Book":** strong. The database must make sure only one person gets the seat.
4. **"My tickets" after paying:** read your own writes. You would panic if your ticket were missing.

Look at steps 2 and 3. The app shows seats with a weak promise and sells them with a strong one. This is a very common pattern: **be relaxed when showing, and strict when deciding.**

In MySQL, the strict step can be a unique rule on `(show_id, seat_number)`. The second person gets an error, and you can say, "Sorry, this seat has just been taken."

## Trade-offs

| Promise | Speed | Works during a network problem? | Surprises for users |
| :--- | :--- | :--- | :--- |
| Strong | Slowest | Not always | None |
| Causal | Medium | Often | Few |
| Read your own writes | Fast for most | Often | Other people see changes later |
| Eventual | Fastest | Yes | The most |

**A good habit:** choose the weakest promise that your users will not notice. You get more speed and fewer failures.

## Confusion trap

### Mistake 1: "Eventual means within one second"
**Wrong idea:** There is a time limit.
**Correct idea:** There is no limit. It is often fast, but under heavy load it can take seconds or longer.

### Mistake 2: "W + R > N makes everything perfectly strong"
**Wrong idea:** The formula solves all problems.
**Correct idea:** It makes sure that reads and writes overlap. Two people writing at the same moment, or a write that only half succeeds, can still cause confusion. The database needs extra rules for that.

### Mistake 3: "Use strong everywhere, to be safe"
**Wrong idea:** Stronger is always better.
**Correct idea:** It makes everything slower and causes more errors during network problems. A view counter does not need it.

## Interview tip

**Question:** "What kind of consistency does your design need?"

**A strong answer:**

> It depends on the feature. For booking a seat, I need strong consistency, because selling it twice is not acceptable. For the user's own profile, I need read-your-own-writes, so I would read from the primary for a few seconds after a change. For view counts, eventual consistency is fine. I prefer the weakest promise that users will not notice, because it is faster and keeps working during failures.

**Follow-up questions:**

- "Explain quorums." With 3 copies, write to 2 and read from 2. Any two groups of 2 share at least one copy, so the newest version is seen.
- "How would you avoid going back in time?" Send each user to the same replica.
- "What is wrong with W = 3?" If one server is down, no write can succeed.

## Key takeaways

1. A **consistency model** is a promise about what users see after a change.
2. **Strong:** everybody sees the change at once. It is safe but slower.
3. **Eventual:** everybody sees it at some point, with no time limit.
4. **Read your own writes:** you always see your own changes.
5. **Monotonic reads:** you never see an older version than before.
6. **Causal:** a reply never appears before its question.
7. With quorums, **W + R > N** means that reads and writes overlap.
8. Be relaxed when showing data, and strict when deciding.

## Quick check

### You save your new name and still see the old one. Which promise is missing?
Read your own writes. You should always see your own changes.

### You see 5 comments, refresh, and see 4. Which promise is missing?
Monotonic reads. You were sent to a replica that is behind.

### There are 3 copies, with W = 2 and R = 2. Why does a read see the newest write?
Any two copies you ask include at least one of the two that saved the write.

### There are 5 copies and W = 3. What is the smallest R that gives an overlap?
3, because `3 + 3 = 6`, which is greater than 5. With R = 2, the sum is only 5.

### How long does eventual consistency take?
There is no promise. It is usually short, but it can be longer when the system is busy.

### Why not use strong consistency for a view counter?
It would make every view slower, and nobody is harmed by a slightly old number.

## Next

**Delivery Guarantees and Idempotent Consumers.** We have looked at data that arrives late. Now, what about messages that arrive twice? Next, you will learn how to make sure that a customer never gets charged two times.
