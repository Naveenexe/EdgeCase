## What and why

Our system now has many servers: database replicas, Redis servers and several apps. They all talk to each other over a network.

What if a cable breaks, and two servers cannot reach each other? Both are still running. Both still get requests. What should they do?

> **In one minute:** When servers cannot talk to each other, a system must choose. It can refuse to answer, so that nobody sees wrong data. Or it can answer with data that may be old. The CAP theorem says it cannot do both.

Many people find this topic hard. It becomes easy with a small story.

## A story with two databases

We have two copies of a database, A and B. Both say `Name = John`.

1. The user changes the name to Rahul. The change goes to A.
2. Before A can tell B, the cable between them breaks.
3. Now A says **Rahul**, and B still says **John**.
4. Another user asks B: "What is the name?"

```mermaid
flowchart TD
    U1["User 1 changes the name"] --> A[("A: Rahul")]
    A -.->|"Broken cable"| B[("B: John")]
    U2["User 2 asks for the name"] --> B
    B --> Q{"What should B say?"}
```

B is not broken. But it knows that it cannot reach A, so its data **may** be old. It has only two honest choices:

- **Choice 1:** "Sorry, I cannot answer right now."
- **Choice 2:** "The name is John", which may be old.

There is no third choice. B cannot give the new name, because nobody has told it. **This is the whole CAP theorem.** Everything below just gives names to these ideas.

## The three letters

### C: Consistency

Every read gets the newest data, or an error. All users see the same thing, no matter which server they ask.

### A: Availability

Every working server gives a real answer to every request. The answer may be old, but it is not an error.

**Be careful:** an error message does not count as an answer here. If B says "503, try later", then B is **not available** in the CAP meaning, even though it replied.

### P: Partition tolerance

A **partition** means the network between servers is broken, so they cannot talk to each other. Partition tolerance means the system keeps working by some rule when this happens.

## Why "pick any two" is misleading

You will often hear, "CAP means pick two out of three." It sounds as if you could pick C and A, and skip P.

But you cannot skip P. Cables break, and switches fail. You do not choose whether this happens. If your data is on more than one server, it will happen one day.

So the real question is:

> **When the network breaks, do you give up C or A?**

```mermaid
flowchart TD
    N{"Is the network working?"}
    N -->|"Yes"| OK["You can have both C and A"]
    N -->|"No, it is broken"| Q{"What matters more?"}
    Q -->|"Correct data"| CP["CP: refuse to answer"]
    Q -->|"Always answering"| AP["AP: answer with old data"]
```

Most of the time, the network is fine, and you do not have to give up either one.

### CP: correct, or no answer

- **Good:** nobody ever sees wrong data.
- **Bad:** some users get errors until the network is repaired.
- **Fits:** money, stock, bookings.

### AP: always an answer

- **Good:** the app keeps working for everyone.
- **Bad:** some users see old data, and two servers may accept different changes. These must be merged later.
- **Fits:** likes, feeds, product descriptions.

### What about CA?

A single MySQL server has no partition between copies, because there is only one copy. So CAP does not really apply to it. That does not make it better. If that one server fails, everything stops.

## It is not only about broken cables

Broken networks are rare. But there is a similar choice every day, even when everything works.

Remember replication lag. When the primary saves a change, it can:

- **Wait** for the replicas. The data is the same everywhere, but writes are slower.
- **Not wait.** Writes are fast, but replicas may be behind.

So even on a normal day, you choose between **speed** and **consistency**. This longer version of CAP is called **PACELC**:

- If there is a **P**artition, choose **A** or **C**.
- **E**lse, choose **L**atency or **C**onsistency.

You do not need to remember the strange name. Remember the idea: copies that always agree cost time.

## Choose for each feature, not for the whole company

People say, "A bank is CP, and Instagram is AP." This is a handy shortcut, but real systems mix both:

| Feature | Choice | Why |
| :--- | :--- | :--- |
| Bank: transfer money | CP | Spending the same ₹500 twice is not acceptable |
| Bank: show nearby branches | AP | An old list is still useful |
| Social app: count likes | AP | 1,041 instead of 1,043 hurts nobody |
| Social app: change the password | CP | The old password must stop working |
| Shop: show a product | AP | A slightly old description is fine |
| Shop: sell the last item | CP | Two people must not buy the same one |

Ask yourself one question: **"What is worse here, an error or an old answer?"**

- For a payment, an old answer is worse. Choose CP.
- For a feed, an error is worse. Choose AP.

## Spring Boot connection

You cannot find a CAP setting in Spring Boot. You make the choice in your code, by deciding what to do when something cannot be reached.

```java
@Service
public class ShopService {

    private final AccountRepository accounts;     // reads the primary database
    private final ProductClient productClient;    // calls another service
    private final ProductCache productCache;      // older copies, kept nearby

    public ShopService(AccountRepository accounts, ProductClient productClient,
                       ProductCache productCache) {
        this.accounts = accounts;
        this.productClient = productClient;
        this.productCache = productCache;
    }

    // CP style: the newest balance, or an error
    public BigDecimal balance(long accountId) {
        return accounts.findBalanceById(accountId)
                .orElseThrow(AccountNotFoundException::new);
    }

    // AP style: the newest product, or an older copy
    public ProductDto product(long id) {
        try {
            ProductDto fresh = productClient.get(id);
            productCache.save(id, fresh);
            return fresh;
        } catch (RestClientException ex) {
            return productCache.find(id).orElseThrow(() -> ex);
        }
    }
}
```

- In `balance`, we do nothing special if the database cannot be reached. The error goes to the user. We **never** replace it with an old number.
- In `product`, we catch the error and show an older copy. If there is no copy, we still have to return an error.

For the first method, turn the error into a clear reply:

```java
@ExceptionHandler(DataAccessResourceFailureException.class)
public ResponseEntity<String> databaseDown() {
    return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
            .body("We cannot show your balance right now. Please try again soon.");
}
```

The exact exception depends on how the failure happens, so test it by stopping your database.

This code shows the **style** of thinking. True CP or AP behaviour depends on how the database itself treats its copies.

## Real-world example

Imagine two cash machines and one bank account with ₹1,000. The connection between the two machines and the bank is lost.

**If the machines are CP:** both say, "Out of service". Customers are annoyed, but no money is lost.

**If the machines are AP:** both still allow withdrawals. Asha takes ₹1,000 from the first machine, and her brother takes ₹1,000 from the second. The account is now at minus ₹1,000.

```mermaid
sequenceDiagram
    participant A as Machine 1
    participant B as Machine 2
    Note over A,B: Both believe the balance is 1,000
    Note over A,B: The connection breaks
    A->>A: Pay out 1,000
    B->>B: Pay out 1,000
    Note over A,B: The connection is repaired
    A->>B: I paid out 1,000
    B->>A: So did I
    Note over A,B: Balance: minus 1,000
```

Some real banks choose a middle way: a machine without a connection may pay out only a small amount. They accept a small risk, so that customers can still get some cash. CAP choices are often **business** choices, not only technical ones.

## Trade-offs

| | CP | AP |
| :--- | :--- | :--- |
| During a partition | Some requests fail | All requests get an answer |
| Data | Always correct | May be old |
| Work afterwards | Little | Copies must be merged |
| Often used by | etcd, ZooKeeper | Cassandra, in its usual setup |

Labels for products are only a rough guide. Many databases let you choose for each request. You will see how in the next lesson.

## Confusion trap

### Mistake 1: "I can choose C and A, and skip P"
**Wrong idea:** Pick any two of the three.
**Correct idea:** Networks break whether you like it or not. You choose between C and A **when** that happens.

### Mistake 2: "It returned an error, so it is available"
**Wrong idea:** A server that replies 503 is available.
**Correct idea:** In CAP, availability means a real answer. An error does not count.

### Mistake 3: "The C in CAP is the C in ACID"
**Wrong idea:** Both letters mean the same.
**Correct idea:** In CAP, it means all copies show the newest data. In ACID, it means the database's own rules are never broken.

### Mistake 4: "Our whole system is AP"
**Wrong idea:** One label fits everything.
**Correct idea:** Choose for each feature. Payments and likes need different choices.

## Interview tip

**Question:** "Explain the CAP theorem."

**A strong answer:**

> When data is copied to several servers, the network between them can break. At that moment, a server that cannot reach the others has two choices. It can refuse to answer, which keeps the data consistent. Or it can answer with data that may be old, which keeps it available. It cannot do both. Since network problems cannot be avoided, the real choice is between consistency and availability during a partition. I would choose for each feature: consistency for payments, availability for a news feed.

Then give an example from the system you are designing. That shows real understanding.

**Follow-up questions:**

- "What about when the network is fine?" You can have both, but you still choose between speed and consistency.
- "Is MySQL CP or AP?" With one server, CAP hardly applies. With replicas, it depends on how you copy data and where you read.
- "How does an AP system repair itself?" When the network returns, the copies exchange changes and settle conflicts by a rule, such as "the newest wins".

## Key takeaways

1. CAP is about data that is **copied to several servers**.
2. A **partition** means that servers cannot reach each other.
3. **Consistency** means the newest data or an error.
4. **Availability** means every working server gives a real answer, maybe an old one.
5. You cannot avoid partitions, so you choose **C or A** when one happens.
6. **CP** fits money and bookings. **AP** fits feeds and likes.
7. When the network is fine, you still choose between speed and consistency.
8. Decide for each **feature**, not for the whole system.

## Quick check

### What is a network partition?
The servers are running, but they cannot talk to each other.

### During a partition, a server returns 503. Is it available in the CAP meaning?
No. Availability means a real answer, not an error. This server chose consistency.

### Why can you not just choose C and A?
Because partitions happen anyway. When one does, you must give up one of the two.

### Two people try to buy the last concert seat. CP or AP?
CP. Showing an error is better than selling the same seat twice.

### A like counter shows 1,041 instead of 1,043. Is that a serious problem?
No. An old number is fine here, so AP is a good choice.

### What is the difference between the C in CAP and the C in ACID?
In CAP, all copies show the newest data. In ACID, a transaction never breaks the database's rules.

## Next

**Consistency Models.** So far, we said that data is either new or old. In real life there are useful steps in between. Next, you will learn them, and choose the right one for each feature.
