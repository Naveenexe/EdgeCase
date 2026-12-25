## What and why

In the last lesson, a CDN moved our files closer to users. Our real data still lives in one place: **MySQL**. It holds users, orders and payments, and it does that job very well.

Now the product grows. We also want to store chat messages, shopping carts and products with very different details. A phone has a screen size. A shirt has a fabric. Do they all belong in the same kind of table?

> **In one minute:** SQL databases keep data in tables with strict rules, and are very good at keeping it correct. NoSQL databases drop some of those rules to gain flexibility or scale. Start with SQL. Move a feature to NoSQL only when you can say why.

Think of storing things at home. A filing cabinet is perfect for documents, because everything has a place. It is a terrible place for a bicycle. Neither is "better". It depends on what you want to store.

## SQL databases

A **SQL database** stores data in tables with rows and columns. MySQL and PostgreSQL are examples. It is also called a **relational** database, because tables can be linked to each other.

Its two big strengths are strict rules and transactions.

### Strict rules

Every row in `orders` has the same columns. If someone tries to save an order for a user who does not exist, the database refuses. Bad data never gets in.

### Transactions

A **transaction** is a group of changes that belong together. Suppose Asha sends Ravi ₹500:

| Step | Asha | Ravi | Total |
| :--- | :--- | :--- | :--- |
| Start | 1,000 | 200 | 1,200 |
| Take 500 from Asha | 500 | 200 | 700 |
| Give 500 to Ravi | 500 | 700 | 1,200 |

What if the server crashes after the second step? Without a transaction, ₹500 has vanished. With a transaction, the database cancels everything, and Asha still has ₹1,000.

```mermaid
flowchart TD
    A["Start the transaction"] --> B["Take 500 from Asha"]
    B --> C["Give 500 to Ravi"]
    C --> D{"Did everything work?"}
    D -->|"Yes"| E["Commit: save both changes"]
    D -->|"No"| F["Roll back: undo both changes"]
```

### ACID

The promises that a transaction makes are called **ACID**:

| Letter | Name | In plain words |
| :--- | :--- | :--- |
| A | Atomicity | All of it happens, or none of it |
| C | Consistency | The database's rules are never broken |
| I | Isolation | People working at the same time do not disturb each other |
| D | Durability | Once saved, it stays saved, even after a power cut |

**What is the weak side of SQL?** All writes usually go to one server. You can make that server bigger, but only up to a point. Splitting it across servers is hard, as you will see in the Sharding lesson.

## The four families of NoSQL

**NoSQL** is a group name for databases that do not use the usual linked tables. There are four main families, and they are very different from each other.

### 1. Key-value: like a locker room

You have a key, and it opens one locker.

- **Example:** `cart:user:42` gives you the cart of user 42.
- **Databases:** Redis, Amazon DynamoDB.
- **Good:** extremely fast when you know the key.
- **Bad:** hard to ask "which carts contain a phone?"

### 2. Document: like a folder of forms

Each item is a document, usually in a JSON-like format. Two documents can have different fields.

```json
{ "name": "Shirt", "size": "L", "fabric": "Cotton" }
```

```json
{ "name": "Phone", "storageGb": 256, "screenInches": 6.1 }
```

- **Databases:** MongoDB.
- **Good:** fits data whose shape varies, and you can read a whole item at once.
- **Bad:** joining documents together is slower and less natural than in SQL.

### 3. Wide-column: like a diary for each topic

Data is grouped by one key and kept in order inside that group.

- **Example:** all the messages of chat room 7, sorted by time.
- **Databases:** Apache Cassandra, ScyllaDB.
- **Good:** handles a huge number of writes. You add servers to grow.
- **Bad:** you must decide your questions first, and design a table for each one. A new kind of question often needs a new table.

### 4. Graph: like a map of friends

Data is stored as things and the links between them.

- **Example:** "Find friends of my friends who like cricket."
- **Databases:** Neo4j.
- **Good:** very good at following many links.
- **Bad:** a special tool. Most apps do not need it.

```mermaid
flowchart TD
    Q["What do you need?"] --> A["Find by one key, very fast"]
    Q --> B["Items with different fields"]
    Q --> C["A huge number of writes, by group and time"]
    Q --> D["Follow links between things"]
    A --> A1["Key-value"]
    B --> B1["Document"]
    C --> C1["Wide-column"]
    D --> D1["Graph"]
```

## SQL and NoSQL side by side

| | SQL | NoSQL (in general) |
| :--- | :--- | :--- |
| Shape of data | Fixed columns | Flexible |
| Links between data | Easy with `JOIN` | Usually done by copying data |
| Transactions | Strong, across many tables | Often limited, depends on the database |
| New kinds of questions | Easy to add | May need a new design |
| Growing to many servers | Hard | Usually built in |

The words "in general" matter. MongoDB, for example, supports transactions across documents. Always check the database you are actually using.

### What does "copying data" mean?

In SQL, an order stores the user's ID, and you join to get the name. In many NoSQL designs, you store the user's name **inside** the order.

- Reading is fast, because everything is in one place.
- If the user changes their name, you must update many copies.

You trade easier reads for harder updates.

## How to choose

Ask these questions in order:

1. **Is it money, stock or bookings?** Choose SQL. It must be exactly right.
2. **Do I need to search and join in many ways?** Choose SQL.
3. **Do I always look it up by one key?** Key-value may fit.
4. **Does every item have different fields?** A document database may fit.
5. **Are there more writes than one server can take?** Wide-column may fit.

If you are not sure, choose SQL. PostgreSQL and MySQL can also store JSON in a column, so you can have some flexibility without a second database.

### You can use more than one

Many systems use different databases for different features:

```mermaid
flowchart TD
    APP["Online shop"] --> P["Orders and payments"]
    APP --> C["Carts and logins"]
    APP --> K["Product details"]
    P --> M[("MySQL")]
    C --> R[("Redis")]
    K --> D[("MongoDB")]
```

**The cost:** each new database is one more thing to learn, monitor, back up and fix at night. There is also no single transaction across all of them.

## Spring Boot connection

Here is a money transfer that uses a real SQL transaction:

```java
@Service
public class TransferService {

    private final AccountRepository accounts;

    public TransferService(AccountRepository accounts) {
        this.accounts = accounts;
    }

    @Transactional
    public void transfer(Long fromId, Long toId, BigDecimal amount) {
        Account from = accounts.findByIdForUpdate(fromId).orElseThrow();
        Account to = accounts.findByIdForUpdate(toId).orElseThrow();

        if (from.getBalance().compareTo(amount) < 0) {
            throw new NotEnoughMoneyException();
        }
        from.withdraw(amount);
        to.deposit(amount);
    }
}
```

- `@Transactional` starts a transaction and saves everything at the end.
- If a `RuntimeException` is thrown, both changes are undone. `NotEnoughMoneyException` must be one of those.
- `findByIdForUpdate` is our own repository method that locks the row, so two transfers cannot spend the same money.
- In a real system, always lock the two accounts in the same order, such as smallest ID first. Otherwise two opposite transfers can wait for each other forever. That is called a **deadlock**.

The lock comes from one annotation in the repository:

```java
@Lock(LockModeType.PESSIMISTIC_WRITE)
@Query("select a from Account a where a.id = :id")
Optional<Account> findByIdForUpdate(@Param("id") Long id);
```

For other databases, Spring offers starters such as `spring-boot-starter-data-mongodb` and `spring-boot-starter-data-redis`. The repository style feels familiar, but the way you design your data must change.

## Real-world example

This is an illustrative food delivery app:

| Data | Database | Why |
| :--- | :--- | :--- |
| Orders and payments | MySQL | Must never be wrong |
| Shopping cart | Redis | Found by user ID, and may expire |
| Restaurant menus | MongoDB | Every menu looks different |
| Location updates from riders | Cassandra | A huge number of writes |

A small company could run all of this on MySQL alone, and that would be a sensible start.

## Trade-offs

| Choice | You gain | You give up |
| :--- | :--- | :--- |
| SQL | Correct data, joins, transactions | Easy growth across many servers |
| NoSQL | Flexible shape or huge scale | Some rules, joins and safety |
| Both | The best fit for each feature | A simpler system |

## Confusion trap

### Mistake 1: "NoSQL is faster than SQL"
**Wrong idea:** Switch to MongoDB, and the app becomes fast.
**Correct idea:** A SQL query with a good index often takes 1 or 2 ms. Slow SQL usually means a missing index.

### Mistake 2: "Big companies do not use SQL"
**Wrong idea:** Large systems outgrow SQL.
**Correct idea:** Many of the largest companies still use MySQL or PostgreSQL for important data, together with other databases.

### Mistake 3: "NoSQL means I do not have to design anything"
**Wrong idea:** No fixed columns, so no planning.
**Correct idea:** You need **more** planning. In many NoSQL databases, you must know your questions before you store the data.

## Interview tip

**Question:** "Would you use SQL or NoSQL for this system?"

**A strong answer:**

> I would look at the data and at how we read it. Orders and payments need transactions, so I would use SQL. If a feature is always looked up by one key, such as a session, I would use a key-value store. If one part has far more writes than a single server can take, such as chat messages, I would consider a wide-column database. I would start with SQL and add another database only for a clear reason, because each one adds work.

The interviewer wants your **reason**, not a favourite.

**Follow-up questions:**

- "What does ACID mean?" Explain it with the money transfer.
- "Can MongoDB do joins?" In a limited way, with `$lookup`. Usually you store related data together instead.
- "What is the cost of storing copies?" Updates become harder, because every copy must change.

## Key takeaways

1. **SQL** uses tables with strict rules, and is great for correct, linked data.
2. A **transaction** means all the changes happen, or none do.
3. **ACID** stands for atomicity, consistency, isolation and durability.
4. NoSQL has four families: **key-value, document, wide-column and graph**.
5. NoSQL often stores copies instead of joining, so reads are easy and updates are harder.
6. Choose by looking at your data and your questions, not by fashion.
7. Start with SQL. Add another database only when you can explain why.

## Quick check

### Why do we use a transaction for a money transfer?
Two changes must happen together. If one fails, the transaction undoes the other, so no money disappears.

### What does the A in ACID stand for?
Atomicity. All the changes happen, or none of them do.

### Which NoSQL family fits a login session that you find by its ID?
Key-value, because you always know the key and need only one item.

### A shop sells shirts, phones and books. Which family handles their different fields well?
Document. Each product can have its own fields. A SQL database with a JSON column can work too.

### Is NoSQL always faster?
No. A well-indexed SQL query is very fast. NoSQL helps with certain shapes of data or with very high scale.

### What is the cost of using three different databases?
More to learn, monitor and back up. You also cannot use one transaction across all of them.

## Next

**Database Indexing.** We said that slow SQL often means a missing index. Next, you will learn what an index is, and how it can turn a 5-second query into a 5-millisecond one.
