## What and why

Every order, user and message needs its own ID. With one MySQL database, this is easy. `AUTO_INCREMENT` counts for us: 1, 2, 3.

In the Sharding lesson, we split our data over several databases. Now each one counts by itself:

- Shard A creates order **1001**.
- Shard B creates order **1001** too.

Two different orders have the same ID. If the first customer opens order 1001, they may see someone else's order.

> **In one minute:** When many servers create IDs, they must not create the same one twice. Good IDs can be made quickly, without asking other servers. If they also grow with time, the database stays fast.

Think of ticket machines at a train station. If every machine printed numbers starting at 1, there would be many tickets with the number 1. But if each machine prints its own machine number first, such as `A-1` and `B-1`, no two tickets are the same.

## What makes a good ID?

| Wish | Why |
| :--- | :--- |
| Unique | Two things must never share an ID |
| Fast to create | You may need thousands per second |
| No central boss | One boss is slow, and everything stops if it fails |
| Grows with time | Keeps database inserts fast |
| Small | It is stored in every index and every link |

No method wins on all of them. Let's look at four.

## Method 1: one server that counts

Keep one small database just for numbers. Every server asks it, "What is the next number?"

- **Good:** very easy, and the numbers grow in order.
- **Bad:** every new order needs an extra network trip. If this database stops, nobody can create anything.

### A better version: take many at once

A server asks for 1,000 numbers in one go.

- Server A gets 1 to 1,000.
- Server B gets 1,001 to 2,000.

Each server hands out its numbers from memory, and asks again when they run out. The central database is used 1,000 times less.

- **New problem:** if server A crashes after using 300 numbers, the other 700 are lost. That is fine. IDs need to be unique, but gaps do not matter.

This is called **range allocation**.

## Method 2: UUID version 4

A **UUID** is a long value of 128 bits. It looks like this:

`550e8400-e29b-41d4-a716-446655440000`

Version 4 is almost completely random. There are so many possible values that you will not see the same one twice in practice.

- **Good:** any server, or even a phone, can create one without asking anyone. Nobody can guess the next one.
- **Bad:** it is twice as big as a `BIGINT`, and it is **random**, which is a problem for MySQL.

### Why does random hurt?

Remember from the Indexing lesson: MySQL stores the table itself in the order of the primary key.

Think of a bookshelf sorted by number. If each new book has the highest number, you just put it at the end. If the numbers are random, you must squeeze every book in somewhere in the middle, and move others to make room.

```mermaid
flowchart TD
    A["New row"] --> B{"What kind of ID?"}
    B -->|"Grows with time"| C["Add it at the end: fast"]
    B -->|"Random"| D["Squeeze it into the middle"]
    D --> E["Pages split, more disk work: slow"]
```

With a small table, you will not notice. With hundreds of millions of rows, inserts become much slower.

## Method 3: UUID version 7

Version 7 is newer, and it fixes this problem. It begins with the current time in milliseconds, and the rest is mostly random.

- **Good:** still no boss, and new IDs go near the end of the table.
- **Bad:** still 128 bits. The time is visible, so anyone can see roughly when it was created.

For many new projects, this is a very good default.

## Method 4: Snowflake

Twitter created this method and shared it publicly. It packs three facts into one 64-bit number, which fits a Java `long` and a MySQL `BIGINT`:

| Part | Size | What it holds |
| :--- | :--- | :--- |
| Sign | 1 bit | Always 0, so the number is positive |
| Time | 41 bits | Milliseconds since a date you choose |
| Machine | 10 bits | Which server made it, 0 to 1,023 |
| Counter | 12 bits | Counts within one millisecond, 0 to 4,095 |

```mermaid
flowchart TD
    T["Time: when?"] --> ID["One 64-bit number"]
    M["Machine: who?"] --> ID
    C["Counter: which one in this millisecond?"] --> ID
```

### Why are they unique?

- Two servers have different machine numbers.
- One server at two different times has different times.
- One server in the same millisecond has a different counter.

### What are the limits?

- 41 bits of milliseconds last about **69 years** from your chosen date.
- There can be **1,024** servers.
- Each server can create **4,096** IDs per millisecond. That is about 4 million per second.

### What new problems does it create?

- **Every server needs its own machine number.** If two servers use the same one, they can create the same ID. In Kubernetes, you need a plan for this.
- **Clocks can go backwards.** Computers correct their clocks over the network. If a clock jumps back, the server could use the same time again and repeat an ID. So the code must check for that.

## Which one should you choose?

```mermaid
flowchart TD
    A{"Do you have only one database?"}
    A -->|"Yes"| B["AUTO_INCREMENT"]
    A -->|"No"| C{"Must it fit in 64 bits?"}
    C -->|"No"| D["UUID version 7"]
    C -->|"Yes"| E{"Can you give each server its own number?"}
    E -->|"Yes"| F["Snowflake"]
    E -->|"No"| G["Range allocation"]
```

Most student projects have one database, so `AUTO_INCREMENT` is right. Do not add Snowflake because it sounds impressive.

## Unique does not mean secret

Suppose your order page is `/orders/1001`. A curious person tries `/orders/1002`. If your code does not check who owns the order, they see a stranger's address.

There are two lessons here:

1. **Always check permission.** This is the real protection.
2. IDs that count up also reveal business facts. If your order today is 5,000 and tomorrow's is 5,300, a competitor knows that you sell about 300 per day.

Some systems use two IDs: a small one inside the database, and a random one in links.

## Spring Boot connection

The easy choice for one database:

```java
@Id
@GeneratedValue(strategy = GenerationType.IDENTITY)
private Long id;
```

A UUID:

```java
@Id
@GeneratedValue(strategy = GenerationType.UUID)
private UUID id;
```

This creates a **random** UUID. For version 7, use a library, or a newer Hibernate version that supports it.

A small Snowflake generator:

```java
@Component
public class SnowflakeIds {

    private static final long START = 1704067200000L;   // 1 January 2024, UTC

    private final long machineId;
    private long lastTime = -1;
    private long counter = 0;

    public SnowflakeIds(@Value("${app.machine-id}") long machineId) {
        if (machineId < 0 || machineId > 1023) {
            throw new IllegalArgumentException("machine-id must be 0 to 1023");
        }
        this.machineId = machineId;
    }

    public synchronized long next() {
        long now = System.currentTimeMillis();
        if (now < lastTime) {
            throw new IllegalStateException("The clock went backwards");
        }
        if (now == lastTime) {
            counter = (counter + 1) & 4095;
            if (counter == 0) {                      // all 4,096 are used
                while (now <= lastTime) {
                    now = System.currentTimeMillis(); // wait for the next millisecond
                }
            }
        } else {
            counter = 0;
        }
        lastTime = now;
        return ((now - START) << 22) | (machineId << 12) | counter;
    }
}
```

- `synchronized` lets only one thread in at a time, so two threads cannot get the same counter.
- `<< 22` moves the time to the left, to make room for the machine (10 bits) and the counter (12 bits).
- Never change `START` later. New IDs could repeat old ones.

**A surprise in the browser:** JavaScript cannot hold very large whole numbers exactly. A Snowflake ID may arrive with wrong last digits. So send it as **text** in your JSON.

## Real-world example

- **Twitter** published Snowflake when it needed IDs from many servers. The IDs also sort roughly by time, which is useful for a timeline.
- **Instagram** has written about a similar idea. Its photo IDs hold the time, the shard number and a counter. So the app can read the ID and know where the photo is stored.

That second idea is clever: the ID does two jobs.

## Trade-offs

| Method | Size | Needs a boss? | Grows with time? | Watch out for |
| :--- | :--- | :--- | :--- | :--- |
| `AUTO_INCREMENT` | 64 bits | Yes, the database | Yes | Repeats across shards |
| Range allocation | 64 bits | Sometimes | Roughly | Gaps |
| UUID v4 | 128 bits | No | No | Slow inserts in huge tables |
| UUID v7 | 128 bits | No | Yes | Shows the time |
| Snowflake | 64 bits | Only for machine numbers | Roughly | Clocks and machine numbers |

## Confusion trap

### Mistake 1: "Snowflake IDs are always in exact order"
**Wrong idea:** A bigger ID was always created later.
**Correct idea:** Clocks on different servers differ a little. The order is only roughly right.

### Mistake 2: "Nobody can guess the ID, so the page is safe"
**Wrong idea:** A UUID replaces a permission check.
**Correct idea:** Links get shared and appear in logs. Always check who is asking.

### Mistake 3: "UUID version 4 costs nothing"
**Wrong idea:** Random IDs are free.
**Correct idea:** They are bigger, and in very large MySQL tables they slow down inserts.

## Interview tip

**Question:** "How would you create unique IDs across many servers?"

**A strong answer:**

> AUTO_INCREMENT does not work across shards, because each one counts by itself. I want IDs that are created locally, are unique and grow with time, so that inserts go to the end of the index. If 128 bits are fine, I would use UUID version 7. If I need 64 bits, I would use Snowflake, which combines the time, a machine number and a counter. Then I must give each server its own machine number, and handle clocks that move backwards.

**Follow-up questions:**

- "How many IDs can Snowflake create?" 4,096 per millisecond on each machine.
- "What if two servers have the same machine number?" They can create the same ID. The numbers must be given out carefully.
- "Why not UUID v4 as a MySQL primary key?" Random values are inserted all over the index, which is slow for huge tables.

## Key takeaways

1. `AUTO_INCREMENT` is perfect for one database, but it repeats across shards.
2. **Range allocation** gives each server a block of numbers.
3. **UUID v4** needs no boss, but it is random and slows down huge MySQL tables.
4. **UUID v7** begins with the time, so inserts stay fast.
5. **Snowflake** packs time, machine and counter into 64 bits.
6. Each server needs its own machine number, and clocks must not go backwards.
7. A unique ID is not a secret. Always check permission.
8. Choose the simplest method that fits your system.

## Quick check

### Why does `AUTO_INCREMENT` fail with two shards?
Each shard counts by itself, so both can create the same number.

### Why are random IDs slow in a huge MySQL table?
The table is stored in ID order. Random IDs must be squeezed into the middle, which causes extra work.

### What are the three useful parts of a Snowflake ID?
The time, the machine number and a counter.

### Two servers have the same machine number. What can happen?
They can create the same ID in the same millisecond.

### A server takes numbers 1 to 1,000 and crashes after using 300. Is that a problem?
No. The other 700 are never used, but gaps do no harm.

### Does a random ID protect a private page?
Not by itself. The server must still check whether the user is allowed to see it.

## Next

**Object Storage.** We can now give every photo its own ID. But where should the photo itself live? Next, you will learn how to store millions of large files.
