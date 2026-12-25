## What and why

In the last lesson, we decided to keep orders and payments in MySQL. At first, it is fast. A year later, the `orders` table has 10 million rows, and this query takes 5 seconds:

```sql
SELECT * FROM orders WHERE user_id = 42;
```

Nothing is broken. MySQL is checking all 10 million rows, one by one, to find the few that belong to user 42.

> **In one minute:** An index is a sorted list that tells the database where each row is. It turns a search through millions of rows into a few quick steps. The cost is slower writes and extra space.

Think of a 600-page textbook. To find "photosynthesis", you could read every page. Or you could open the index at the back, find the word and go straight to page 214. A database index is the same idea.

**This is usually the first thing to check when a query is slow.** It is cheaper than adding a cache, a server or a new database.

## Without an index: read everything

When MySQL has no index to use, it does a **full table scan**. It reads every row and asks, "Is this one user 42?"

| Rows in the table | Rows checked |
| :--- | :--- |
| 1,000 | 1,000 |
| 1 million | 1 million |
| 10 million | 10 million |

The work grows with the table. That is why an app can be fast in testing, with 100 rows, and slow in real life.

## With an index: a few steps

MySQL keeps an index in a structure called a **B+ tree**. You do not need the details. You need the idea: **it is sorted, and every step throws away most of what is left.**

Think of guessing a number between 1 and 1,000. If someone says "higher" or "lower" each time, you need at most 10 guesses, not 1,000. A B+ tree is even better, because each step has hundreds of choices instead of two.

```mermaid
flowchart TD
    R["Top: which range has 42?"] --> A["1 to 1,000"]
    R --> B["1,001 to 2,000"]
    R --> C["2,001 and above"]
    A --> A1["1 to 40"]
    A --> A2["41 to 80"]
    A2 --> L["user 42: orders 7, 58 and 910"]
```

Suppose each step has 500 choices. Then:

- 2 steps can reach `500 × 500 = 250,000` rows.
- 3 steps can reach **125 million** rows.

So MySQL finds one user among 10 million rows in about 3 steps.

## Two kinds of index in MySQL

This explains many things that look strange at first.

- The **primary key** index holds the **whole row**. The table itself is stored in order of `id`. It is also called the **clustered index**.
- Every other index is a **secondary index**. It holds only the indexed column and the `id` of the row.

So a search by email takes two trips:

```mermaid
flowchart TD
    A["Find email asha@mail.com"] --> B["Email index says: id is 42"]
    B --> C["Primary key index: go to id 42"]
    C --> D["Read the whole row"]
```

The second trip can be skipped. If the index already has every column you asked for, MySQL does not need the row. This is called a **covering index**. It is one more reason to avoid `SELECT *`.

## Indexes on two columns

You often search by one column and sort by another:

```sql
SELECT id, total, created_at
FROM orders
WHERE user_id = 42
ORDER BY created_at DESC
LIMIT 20;
```

The best index here covers both columns:

```sql
CREATE INDEX idx_user_created ON orders (user_id, created_at);
```

This is a **composite index**. It is sorted by `user_id` first. For each user, it is then sorted by `created_at`.

### The order of the columns matters

Think of a phone book. It is sorted by last name, then by first name.

| You look for | Easy? | Why |
| :--- | :--- | :--- |
| Last name Sharma | Yes | All the Sharmas are together |
| Last name Sharma, first name Rahul | Yes | Inside Sharma, first names are sorted |
| First name Rahul only | No | Rahuls are spread all over the book |

An index on `(user_id, created_at)` behaves the same way:

| Query filters on | Does the index help? |
| :--- | :--- |
| `user_id` | Yes |
| `user_id` and `created_at` | Yes |
| `created_at` only | Usually not |

This is called the **leftmost prefix rule**: you must use the index's columns from the left, without skipping the first.

**A simple guide:** put the columns you compare with `=` first, and the column you sort or use as a range last.

## When MySQL ignores your index

You created an index, but the query is still slow. These are the usual reasons:

| Problem | Example | Better |
| :--- | :--- | :--- |
| A function on the column | `WHERE YEAR(created_at) = 2026` | `WHERE created_at >= '2026-01-01' AND created_at < '2027-01-01'` |
| A wildcard at the start | `LIKE '%gmail.com'` | `LIKE 'rahul%'` can use it |
| Too many rows match | 99% of the rows have `active = 1` | Reading the whole table is faster |
| Different types | `phone = 98765` when `phone` is text | `phone = '98765'` |

The first one makes sense if you think of the phone book again. It is sorted by name. If someone asks for "names with 6 letters", the order does not help you.

## Every index has a cost

If indexes are so good, why not index every column?

Because each index is a separate sorted list, and it must be updated on every write. With 8 indexes, adding one order means updating the table and 8 lists.

```mermaid
flowchart TD
    I["Insert 1 order"] --> T["Update the table"]
    I --> A["Update index 1"]
    I --> B["Update index 2"]
    I --> C["Update index 3"]
```

Indexes also take up disk space and memory. So add an index for a real, frequent query, and remove the ones nobody uses.

## Check with EXPLAIN

Never guess whether an index is used. Ask MySQL. Put `EXPLAIN` in front of the query:

```sql
EXPLAIN SELECT id, total, created_at FROM orders WHERE user_id = 42;
```

Look at three columns in the answer:

| Column | Bad sign | Good sign |
| :--- | :--- | :--- |
| `type` | `ALL`, which means a full scan | `ref`, `range` or `const` |
| `key` | `NULL`, so no index is used | The name of your index |
| `rows` | Millions | A small number |

## Spring Boot connection

You can describe an index on the entity:

```java
@Entity
@Table(
    name = "orders",
    indexes = @Index(name = "idx_user_created", columnList = "user_id, created_at")
)
public class Order {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;
}
```

**Be careful:** `@Index` works only when Hibernate creates the tables for you. In real projects, that is normally turned off. Create the index in a migration file instead, using a tool such as **Flyway**:

```sql
-- V7__add_order_index.sql
CREATE INDEX idx_user_created ON orders (user_id, created_at);
```

A **migration** is a file that changes the database step by step, so every environment ends up the same.

Your repository method stays simple:

```java
List<Order> findTop20ByUserIdOrderByCreatedAtDesc(Long userId);
```

Spring writes a query with a filter on `user_id` and a sort on `created_at`, which is exactly what our index is made for.

## Real-world example

Think of the "Your orders" page in a shopping app. This is an illustrative case. The table has 50 million orders, and you have 35 of them.

- **Without an index:** 50 million rows are checked, each time anyone opens the page.
- **With the index on `(user_id, created_at)`:** MySQL jumps to your section, which is already sorted by date, and reads 20 entries.

The page stays fast even if the table doubles, because **your** section stays small.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Reads become much faster | Every write does more work |
| One line of SQL, no new servers | Uses disk space and memory |
| Can also keep values unique | Too many indexes are hard to manage |

**When to add one:** on columns used often in `WHERE`, `JOIN` and `ORDER BY`.

**When not to:** on tiny tables, on columns nobody searches, or on columns with only two values.

**One warning:** adding an index to a very large, busy table can take a long time and slow the system down. Do it at a quiet hour, and test it first.

## Confusion trap

### Mistake 1: "Index every column to be safe"
**Wrong idea:** More indexes mean a faster database.
**Correct idea:** Each one slows down every write. Add an index only for queries you really run.

### Mistake 2: "An index on (user_id, created_at) helps a search by date"
**Wrong idea:** Both columns are in the index, so both are fast.
**Correct idea:** It is sorted by user first. For a search by date only, you need another index that starts with `created_at`.

### Mistake 3: "Our table has 5 million rows, so we need more servers"
**Wrong idea:** Millions of rows are too many for one MySQL server.
**Correct idea:** With good indexes, one server can often handle many millions of rows. Check the indexes first.

## Interview tip

**Question:** "A query became slow as the table grew. What do you do?"

**A strong answer:**

> I would run EXPLAIN to see whether it does a full table scan. If it does, I would add an index that matches the query, with the equality columns first and the sort column last. I would check that the query does not use a function on the column, because that stops the index from working. Then I would run EXPLAIN again to prove it is used. I would also remember that each index makes writes a little slower.

**Follow-up questions:**

- "Why not index everything?" Writes would become slow, and memory would be wasted.
- "What is a covering index?" An index with all the columns the query needs, so the row itself is not read.
- "When will an index not help?" When most rows match, or when the query changes the column with a function.

## Key takeaways

1. Without an index, MySQL reads every row. This is a **full table scan**.
2. An **index** is a sorted structure that finds rows in a few steps, even among millions.
3. The primary key index holds the whole row. Other indexes hold the column and the `id`.
4. In a **composite index**, the order of the columns matters. Start from the left.
5. Functions on a column and a leading `%` stop the index from being used.
6. Every index makes writes slower. Add only the ones you need.
7. Use `EXPLAIN` to check, before and after.

## Quick check

### Why does a query get slower as the table grows?
If there is no useful index, MySQL checks every row. More rows mean more work.

### How is a database index like the index of a book?
Both are sorted lists that tell you where to look, so you do not have to read everything.

### You have an index on `(user_id, created_at)`. Which search will not use it well?
A search by `created_at` only, because the index is sorted by `user_id` first.

### Why is `WHERE YEAR(created_at) = 2026` slow?
The index is sorted by the full date, not by the year. Use a date range instead.

### What is the cost of adding an index?
Every insert, update and delete does more work, and the index uses disk space and memory.

### What does `type: ALL` mean in EXPLAIN?
MySQL is reading the whole table. On a large table, you probably need an index.

## Next

**Database Replication.** Our queries are fast now, but there is still only one MySQL server. If it fails, everything stops. Next, you will learn how to keep copies of the whole database.
