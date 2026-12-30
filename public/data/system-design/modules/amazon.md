## What and why

There is one phone left, and 500 people press "Buy" at the same second. Exactly **one** of them may get it.

If two people get an order confirmation, you must write an apology to one of them. This is called **overselling**, and it is the central problem of every online shop.

At the same time, millions of people are only looking. They want fast pages, and it does not matter to them whether there are 17 or 18 pieces left.

> **In one minute:** Looking around uses copies and caches. Buying uses the real database. One careful update makes sure that the stock never falls below zero. The goods are reserved for 15 minutes when the customer goes to checkout. If they do not pay, the goods go back.

Think of a cinema. The poster outside may say "Seats available". But only the person at the ticket desk knows for sure. When you begin to pay, your seat is held for a few minutes.

## What must it do?

### Functional requirements

1. Search for products and look at them.
2. Put products into a cart. It should still be there tomorrow, also on another device.
3. Buy and pay.
4. See old orders with the prices of that time.

### Non-functional requirements

- **Never sell more than we have.**
- **Never charge twice** for one order.
- **Fast pages**, even during a big sale.
- **The cart always works.** A customer who cannot add something buys somewhere else.

## Estimation

Assumptions:

- 10 million product views per day.
- 2 of 100 views lead to an order.
- During a big sale, there is 20 times more traffic.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Views on average | 10 million / 100,000 seconds | **100 per second** |
| Orders on average | 100 × 2% | **2 per second** |
| Views in a sale | 100 × 20 | **2,000 per second** |
| Orders in a sale | 2 × 20 | **40 per second** |
| Product data | 5 million products × 10 KB | **50 GB** |

**So we need:**

- 2,000 views per second are easy with a cache.
- 40 orders per second are easy for MySQL.

So where is the difficulty? In a sale, a large part of these orders want **the same product**. They all need the same row at the same time. The average hides this. In an interview, say it aloud.

## API design

- **Search:** `GET /api/v1/products?q=headphones&cursor=...`
- **Cart:** `PUT /api/v1/cart/items/9012` with `{ "quantity": 1 }`
- **Go to checkout:**

```http
POST /api/v1/orders
Idempotency-Key: 4b1e-09

{
  "items": [ { "productId": 9012, "quantity": 1 } ],
  "addressId": 33
}
```

```http
HTTP/1.1 201 Created

{
  "orderId": 70015,
  "status": "WAITING_FOR_PAYMENT",
  "total": 12999.00,
  "reservedUntil": "2026-06-01T18:15:00Z"
}
```

If the product is sold out, we answer 409 with a clear message.

Why `PUT` for the cart? "Set the quantity to 1" can be repeated without harm. "Add one more" cannot.

## Data model

```sql
CREATE TABLE products (
    id    BIGINT PRIMARY KEY,
    name  VARCHAR(200) NOT NULL,
    price DECIMAL(10,2) NOT NULL
);

CREATE TABLE stock (
    product_id BIGINT PRIMARY KEY,
    available  INT NOT NULL,
    reserved   INT NOT NULL,
    CHECK (available >= 0)
);

CREATE TABLE orders (
    id              BIGINT PRIMARY KEY,
    customer_id     BIGINT NOT NULL,
    status          VARCHAR(25) NOT NULL,
    total           DECIMAL(10,2) NOT NULL,
    reserved_until  TIMESTAMP NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    UNIQUE KEY uk_key (customer_id, idempotency_key),
    KEY idx_expiry (status, reserved_until)
);

CREATE TABLE order_items (
    order_id   BIGINT NOT NULL,
    product_id BIGINT NOT NULL,
    name       VARCHAR(200) NOT NULL,
    price      DECIMAL(10,2) NOT NULL,
    quantity   INT NOT NULL,
    PRIMARY KEY (order_id, product_id)
);
```

Three details:

- **Stock has its own table.** It changes all the time, but the description of a product almost never does.
- **`CHECK (available >= 0)`** is a safety net. Even with a mistake in our code, the database refuses a negative number. MySQL enforces this from version 8.0.16.
- **The price is copied** into `order_items`, as in the Zomato lesson.

## Simple design

```mermaid
flowchart TD
    U["Customer"] --> A["Spring Boot"]
    A --> D[("MySQL: products, stock, orders")]
    A --> P["Payment company"]
```

One app and one database. All tables are together, so one normal transaction can reserve the goods and save the order. Many shops run like this for years.

## What breaks as traffic grows

1. **Overselling.** Two requests read "1 left" at the same time, and both sell it.
2. **Browsing disturbs buying.** Thousands of product pages keep the database busy, and orders have to wait.
3. **Goods in forgotten carts.** If putting something into the cart reserved it, 500 people who are just looking would empty the shop.
4. **One hot row.** In a sale, 5,000 people want the same phone. All updates wait in line for one row.

## Final architecture

```mermaid
flowchart TD
    U["Customer"] --> G["API gateway"]
    G --> S["Product service"]
    G --> C["Cart service"]
    G --> O["Order service"]
    S --> E["Elasticsearch, Redis, CDN"]
    C --> R[("Cart store")]
    O --> M[("MySQL: orders and stock")]
    O --> K["Kafka"]
    K --> N["Payment, shipping, emails"]
```

There are three areas with different rules:

| Area | What matters | How old may the data be? |
| :--- | :--- | :--- |
| Looking | Speed | Some seconds or minutes |
| Cart | Always available | Rarely matters |
| Buying | Exactly right | Not at all |

Note that **orders and stock stay in the same database**. We could split them into two services. But then we would need a saga for the most important step. As long as one database is enough, one transaction is much easier.

## Deep dive 1: never sell too much

### The wrong way

```java
// WRONG
int available = stock.getAvailable();
if (available >= 1) {
    stock.setAvailable(available - 1);
}
```

Two requests read 1. Both think that it is enough. Both write 0. Two phones were sold, but there was only one.

### The right way

One update that checks and changes at once:

```sql
UPDATE stock
SET available = available - 1,
    reserved  = reserved + 1
WHERE product_id = 9012 AND available >= 1;
```

- **1 row changed:** you have it.
- **0 rows changed:** sold out.

```mermaid
sequenceDiagram
    participant A as Asha
    participant D as MySQL (1 left)
    participant R as Ravi
    A->>D: Take 1 if available
    R->>D: Take 1 if available
    Note over D: One after the other
    D-->>A: 1 row: reserved for you
    D-->>R: 0 rows: sold out
```

This is the same trick as with the driver in the Uber lesson. When you remember only one line of SQL from this whole course, remember this one.

### When do we reserve?

| Moment | Result |
| :--- | :--- |
| Putting it into the cart | Too early. Many carts are never bought |
| After the payment | Too late. Someone pays, and then nothing is left |
| **Going to checkout** | Right. The customer is serious, and the goods are safe while they pay |

But what if the customer closes the browser now? The phone would be reserved forever. So every reservation has an end:

```mermaid
stateDiagram-v2
    [*] --> WAITING_FOR_PAYMENT: Reserved for 15 minutes
    WAITING_FOR_PAYMENT --> PAID: Payment worked
    WAITING_FOR_PAYMENT --> EXPIRED: 15 minutes are over
    PAID --> SHIPPED
    EXPIRED --> [*]: Goods are for sale again
```

A job looks every minute for orders that are too old, and gives the goods back.

### The payment arrives too late

At 14:59 the customer pays. At 15:00 our job lets the order expire. At 15:02 the message "paid" arrives.

1. The job and the payment both use an update with a condition: "only if it is still waiting". So only one wins.
2. If the order has already expired, but the money has come, we try to reserve the goods again.
3. If they are gone, we give the money back.

Never ignore such a payment. Somewhere, a real person is missing ₹12,999.

## Deep dive 2: the big sale

50,000 people want 100 phones, at exactly 12:00.

### Why one row is a problem

MySQL must do the updates on one row one after the other. If each transaction holds the row for 5 ms, that makes at most 200 per second. The 50,000th person waits for 250 seconds. All other orders suffer too, because all connections are busy.

### Say "no" early

49,900 of these people cannot get a phone. Why should they reach the database at all?

```mermaid
flowchart TD
    A["50,000 people press Buy"] --> B["Redis: a counter from 100 down to 0"]
    B -->|"49,900"| C["Sold out: answered in milliseconds"]
    B -->|"100"| D["MySQL: the real reservation"]
```

Redis counts down in memory and is very fast. Only those who got a number go on to MySQL. **MySQL still decides in the end.** Redis is only the doorman.

If someone does not pay, both numbers must go up again.

**What if Redis and MySQL disagree?** If Redis lets too many through, MySQL refuses. If Redis lets too few through, some phones are left over, and we correct the counter. We never sell too much.

### Other ways

- **Keep transactions short.** Never call the payment company while you hold the row. This alone often helps the most.
- **A waiting room.** Give every person a number and let them in group by group. Ticket shops do this for concerts.
- **Split the stock.** Ten rows with 10 phones each, and each order picks one. Ten updates can run at the same time. But near the end, you must look in all rows.

## The cart

A cart is different from an order. A small mistake does not hurt, but it must always be there.

- Each user has one entry, found by one key. A key-value store fits perfectly.
- If two devices change it at the same time, we may put both versions together. Something extra in the cart is better than something missing.
- The cart never promises the price or the stock. Checkout checks both again.

**Amazon** published a famous paper about its system **Dynamo** in 2007. The shopping cart was one of its examples: customers must be able to add products, even when servers fail.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Elasticsearch is down | Show categories and popular products from the cache |
| Redis is down | Read from MySQL, with a limit. In a sale, let only a few people in |
| The customer taps "Buy" twice | The idempotency key gives the same order back |
| The payment company does not answer | The order keeps waiting. Ask again with the same key |
| The job for old orders stops | Goods stay reserved. An alarm must tell us |
| Two products, and one is sold out | The whole transaction is undone, and we tell the customer |

**A detail about two products:** Asha orders A and B, and Ravi orders B and A. Each holds one row and waits for the other. This is a **deadlock**. The solution is easy: always reserve in the same order, for example sorted by product ID.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Three areas: looking, cart and buying |
| 5 to 10 min | Maths: the average is small, but one product is hot |
| 10 to 20 min | Tables and simple design |
| 20 to 35 min | Overselling, then reservations with an end |
| 35 to 45 min | The big sale, late payments and failures |

**Come to the problem of overselling quickly.** It is what the interviewer is waiting for.

## Spring Boot connection

The most important line of the shop:

```java
public interface StockRepository extends JpaRepository<Stock, Long> {

    @Modifying
    @Query("""
           update Stock s
           set s.available = s.available - :quantity,
               s.reserved = s.reserved + :quantity
           where s.productId = :productId and s.available >= :quantity
           """)
    int reserve(@Param("productId") Long productId, @Param("quantity") int quantity);
}
```

Going to checkout:

```java
@Service
public class CheckoutService {

    private final StockRepository stock;
    private final ProductRepository products;
    private final OrderRepository orders;

    public CheckoutService(StockRepository stock, ProductRepository products,
                           OrderRepository orders) {
        this.stock = stock;
        this.products = products;
        this.orders = orders;
    }

    @Transactional
    public Order checkout(long customerId, String key, List<CartItem> cart) {
        Optional<Order> known = orders.findByCustomerIdAndIdempotencyKey(customerId, key);
        if (known.isPresent()) {
            return known.get();
        }

        Order order = new Order(customerId, key,
                Instant.now().plus(Duration.ofMinutes(15)));

        List<CartItem> sorted = cart.stream()
                .sorted(Comparator.comparing(CartItem::productId))   // no deadlocks
                .toList();

        for (CartItem item : sorted) {
            if (stock.reserve(item.productId(), item.quantity()) == 0) {
                throw new SoldOutException(item.productId());        // undoes everything
            }
            Product product = products.findById(item.productId()).orElseThrow();
            order.add(product.getId(), product.getName(),
                    product.getPrice(), item.quantity());
        }
        return orders.save(order);
    }
}
```

- All products are reserved, or none. The exception undoes the rest.
- The quantity must be at least 1. A negative number would **increase** the stock. Check this in the request.
- There is **no** call to the payment company in this method. It comes after the transaction, so that no row is held while we wait.

The job that gives goods back:

```java
@Scheduled(fixedDelay = 60_000)
@SchedulerLock(name = "expireOrders", lockAtMostFor = "PT5M")
public void expireOldOrders() {
    for (Long orderId : orders.findIdsToExpire(Instant.now())) {
        expiry.expireIfStillWaiting(orderId);   // one small transaction each
    }
}
```

`expireIfStillWaiting` first changes the status with a condition. Only if this worked does it give the goods back. Otherwise a job that runs twice would give them back twice, and we would oversell after all.

## Real-world example

Look at any large shop during a sale. You will often see "Only 3 left" on the product page, and then "Sold out" at checkout. This is not a mistake. The page comes from a cache, and checkout asks the real stock.

Our design is an illustration, and not a description of Amazon's own systems. Only the paper about Dynamo is a public source here.

Some businesses even oversell **on purpose**. Airlines sell a few seats too many, because some passengers never come. So ask in an interview what the business wants.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Product pages from a cache | Fast | "In stock" can be wrong for some seconds |
| Reserve at checkout | Goods are safe while paying | Goods are blocked for up to 15 minutes |
| Orders and stock in one database | One easy transaction | They must be scaled together |
| Redis as a doorman in a sale | The database survives | Two numbers to keep in line |

**How long should a reservation last?** With 5 minutes, some people do not finish paying. With 60, goods are blocked for too long. For a concert, you choose less than for furniture.

## Confusion trap

### Mistake 1: "Read the stock, check it in Java, then save"
**Wrong idea:** An `if` protects us.
**Correct idea:** Two requests can read the same number. Put the check into the update.

### Mistake 2: "Reserve when it goes into the cart"
**Wrong idea:** Then the customer can be sure to get it.
**Correct idea:** Most carts are never bought. The shop would look empty although everything is still there.

### Mistake 3: "Show old orders with the price from the product table"
**Wrong idea:** The price is already there, so why copy it?
**Correct idea:** The price will change, and old receipts would change with it. Copy it into the order.

## Interview tip

**Question:** "How do you make sure that you never sell more than you have?"

**A strong answer:**

> I use one update that takes the goods only if enough are available. If no row was changed, the product is sold out. The database handles updates of one row one after the other, so two people can never get the last piece. I reserve when the customer goes to checkout, and the reservation ends after 15 minutes. For a big sale, I put a counter in Redis in front, so that most people get a quick "sold out" and never reach the database.

**Follow-up questions:**

- "Would `@Version` work too?" Yes, but with many buyers, most attempts fail and must be repeated. The update with a condition is better here.
- "What about several warehouses?" One stock row for each product and warehouse. Choose the nearest one that has enough.
- "How do you stop bots?" Limit requests for each account, and allow only one piece for each customer.

## Key takeaways

1. A shop has three areas: **looking, cart and buying**. Each has its own rules.
2. Looking uses **copies**. Buying uses the **original**.
3. One update with **"only if available"** prevents overselling.
4. Reserve at **checkout**, not in the cart, and only for a limited time.
5. Give goods back only once, even if a job runs twice.
6. In a big sale, let **Redis** say "sold out" early. MySQL still decides.
7. Never call the payment company while you hold a database row.
8. Copy the **price** into the order, so that receipts never change.

## Quick check

### Two people buy the last phone at the same moment. How do we know who gets it?
The update changes one row for the first person and no row for the second.

### Why do we not reserve products in the cart?
Most carts are never bought, and the products would be blocked for others.

### What happens if a customer leaves during the payment?
After 15 minutes, the order expires, and the goods are for sale again.

### Why does the average number of orders hide the real problem?
In a sale, many orders want the same product, so all updates wait for the same row.

### In a sale, what is the job of Redis?
It counts down quickly and turns most people away, so that they never reach MySQL.

### Why do we sort the products before we reserve them?
So that two orders never wait for each other. That would be a deadlock.

## Next

**Google Drive.** We have now sold products and shown films. Next, you will keep the same files in line on a laptop, a phone and a tablet, even when two people change them at once.
