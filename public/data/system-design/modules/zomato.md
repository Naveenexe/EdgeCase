## What and why

It is 8 PM and you are hungry. You search for "biryani", choose a restaurant and pay. Forty minutes later, the food is at your door.

With Uber, two people had to be brought together. Here there are **three**:

- The **customer** wants to eat.
- The **restaurant** must accept the order and cook it.
- The **rider** must be there when the food is ready, and not much earlier.

There is one more difference. Taxis are needed all day. Food is ordered mostly at **lunch and dinner**, and then everybody comes at once.

> **In one minute:** Searching and ordering are treated differently. Search must be fast, and may be a few seconds old. Ordering must be exactly right, so the server checks every price again. After the payment, each step runs in the background: the restaurant accepts, a rider is found, and the food is delivered. If a step fails, the money goes back.

Think of a wedding kitchen. The menu on the wall may be slightly out of date. But when you order, the cook checks whether there is any rice left.

## What must it do?

### Functional requirements

1. Find open restaurants nearby, also by dish.
2. See the menu.
3. Order and pay.
4. The restaurant accepts or refuses.
5. A rider picks the food up, and the customer follows them on the map.

### Non-functional requirements

- **Search is fast:** under 200 ms.
- **Orders are exact:** no double orders, and no wrong prices.
- **Ready for the rush:** 10 times more traffic at 1 PM and 8 PM.
- **A failed order gives the money back** by itself.

## Estimation

Assumptions:

- 1 million orders per day.
- For each order, there are 50 searches and menu views.
- 100,000 riders are online in the evening. Each reports a position every 4 seconds.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Orders on average | 1 million / 100,000 seconds | **10 per second** |
| Orders at 8 PM | 10 × 10 | **100 per second** |
| Searches at 8 PM | 100 × 50 | **5,000 per second** |
| Positions | 100,000 / 4 | **25,000 per second** |

**So we need:**

- Orders are few. One MySQL database can handle 100 per second.
- Searches are many. They need a search engine and a cache.
- Positions belong in memory. You already designed this for Uber.

Again, three parts of one app have completely different needs.

## API design

- **Search:** `GET /api/v1/restaurants?lat=12.97&lon=77.59&q=biryani`
- **Menu:** `GET /api/v1/restaurants/88/menu`
- **Order:**

```http
POST /api/v1/orders
Idempotency-Key: 81c2-77

{
  "restaurantId": 88,
  "items": [ { "itemId": 501, "quantity": 2 } ],
  "expectedTotal": 640.00
}
```

```http
HTTP/1.1 201 Created
{ "orderId": 9001, "status": "WAITING_FOR_PAYMENT", "total": 640.00 }
```

**Look at `expectedTotal`.** We do not use it to charge the customer. We compare it with our own total. If the price has changed in the meantime, we answer 409, and the app says, "The price is now ₹680. Is that okay?"

- **Follow the order:** `GET /api/v1/orders/9001/stream`, with SSE from the Real-time lesson.

## Data model

MySQL holds the truth:

```sql
CREATE TABLE menu_items (
    id            BIGINT PRIMARY KEY,
    restaurant_id BIGINT NOT NULL,
    name          VARCHAR(100) NOT NULL,
    price         DECIMAL(10,2) NOT NULL,
    available     BOOLEAN NOT NULL,
    KEY idx_restaurant (restaurant_id)
);

CREATE TABLE orders (
    id              BIGINT PRIMARY KEY,
    customer_id     BIGINT NOT NULL,
    restaurant_id   BIGINT NOT NULL,
    rider_id        BIGINT NULL,
    status          VARCHAR(25) NOT NULL,
    total           DECIMAL(10,2) NOT NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    created_at      TIMESTAMP NOT NULL,
    UNIQUE KEY uk_key (customer_id, idempotency_key)
);

CREATE TABLE order_items (
    order_id BIGINT NOT NULL,
    item_id  BIGINT NOT NULL,
    name     VARCHAR(100) NOT NULL,
    price    DECIMAL(10,2) NOT NULL,
    quantity INT NOT NULL,
    PRIMARY KEY (order_id, item_id)
);
```

Why are `name` and `price` stored again in `order_items`? Because a restaurant may change its prices tomorrow. The receipt from today must stay the same.

Two copies make reading fast:

- **Elasticsearch** for search by place and dish
- **Redis** for menus

## Simple design

```mermaid
flowchart TD
    C["Customer"] --> A["Spring Boot"]
    R["Restaurant tablet"] --> A
    D["Rider"] --> A
    A --> M[("MySQL")]
```

One Spring Boot app with clear packages, such as `restaurant`, `order`, `payment` and `delivery`. This is a **modular monolith**. For one city, it is an excellent start.

## What breaks as traffic grows

1. **Search kills the database.** `LIKE '%biryani%'` cannot use a normal index, so MySQL reads all rows. This happens 5,000 times per second, just when orders need the database.
2. **Prices from the phone.** If the server trusts the price in the request, a clever person pays ₹1 for a meal.
3. **Old menus.** The paneer is sold out, but the cached menu still shows it.
4. **Slow tablets.** The restaurant needs 2 minutes to accept. No request should wait that long.
5. **The 8 PM wall.** Traffic grows 10 times within minutes, and new servers need time to start.

## Final architecture

```mermaid
flowchart TD
    C["Customer app"] --> G["API gateway"]
    G --> S["Search service"]
    G --> O["Order service"]
    S --> E["Elasticsearch and Redis"]
    O --> M[("MySQL: orders, menus")]
    O --> K["Kafka"]
    K --> R["Restaurant service"]
    K --> D["Rider service"]
    M -.->|"Changes"| E
```

- **Search** has its own data and cannot disturb orders.
- **Orders** talk to the real database.
- **Kafka** connects the steps after the payment.
- Changes in the menu flow from MySQL to the search data, usually within seconds.

## Deep dive 1: two kinds of truth

### Search may be slightly wrong

A rating changes from 4.3 to 4.4. If some people see 4.3 for another 10 seconds, nothing happens. So search uses copies. This is **eventual consistency**.

### Ordering must be right

When the customer presses "Pay", we no longer trust any copy. We ask MySQL:

1. Is the restaurant open right now?
2. Is every dish available?
3. What does each dish cost **now**?

Then we calculate the total ourselves.

```mermaid
flowchart TD
    A["Order arrives"] --> B{"Is this key already known?"}
    B -->|"Yes"| C["Return the first order"]
    B -->|"No"| D["Read prices from MySQL"]
    D --> E{"Open, available, same total?"}
    E -->|"No"| F["409: tell the customer what changed"]
    E -->|"Yes"| G["Save the order and start the payment"]
```

**The rule:** copies are for looking, and the original is for paying.

It is like a price tag in a shop. The tag may be old, but the cash register always has the real price.

## Deep dive 2: from the payment to the door

Four steps follow, and each can take minutes or fail:

1. Take the money.
2. The restaurant accepts.
3. Find a rider.
4. Deliver.

No database transaction can stay open for 40 minutes. So we use a **saga** from the Distributed Transactions lesson. Every step is saved, and every step has a way to undo it.

```mermaid
stateDiagram-v2
    [*] --> WAITING_FOR_PAYMENT
    WAITING_FOR_PAYMENT --> WAITING_FOR_RESTAURANT: Paid
    WAITING_FOR_RESTAURANT --> COOKING: Accepted
    WAITING_FOR_RESTAURANT --> REFUNDING: Refused or 3 minutes over
    COOKING --> ON_THE_WAY: Rider has the food
    ON_THE_WAY --> DELIVERED
    REFUNDING --> CANCELLED: Money is back
```

### What if the restaurant does not answer?

Perhaps the tablet has no battery. The customer should not wait forever:

- After 1 minute, the tablet rings louder, and the restaurant may get a call.
- After 3 minutes, we cancel and give the money back.

A job looks every few seconds for orders that have waited too long.

### Accepting at the last second

At 2:59 the restaurant presses "Accept". At 3:00 our job wants to cancel. Who wins?

You know the answer from Uber: one update with a condition.

```sql
UPDATE orders SET status = 'COOKING'
WHERE id = 9001 AND status = 'WAITING_FOR_RESTAURANT';
```

The job uses the same condition. Only one of them can change the row.

### When should the rider come?

If the rider comes at once, they wait 20 minutes at the restaurant. If they come too late, the food gets cold.

So we estimate two times:

- The food needs 20 minutes.
- A rider needs about 7 minutes to get there.

Then we start looking for a rider after about 10 minutes. This leaves some time to find one.

```mermaid
sequenceDiagram
    participant O as Order service
    participant R as Restaurant
    participant D as Rider service
    participant C as Customer
    O->>R: New order
    R-->>O: Accepted, 20 minutes
    O-->>C: Your food is being cooked
    Note over O: About 10 minutes later
    O->>D: Find a rider
    D-->>O: Rider 31
    D->>R: Picks up the food
    O-->>C: On the way
```

For finding the rider, we use the same ideas as for Uber: positions in Redis, and an update that takes a rider only if they are free. One rider can also carry two orders that go in the same direction.

## The 8 PM wall

Normal autoscaling looks at the CPU, sees that it is high and starts new servers. That takes a few minutes, and the rush is already here.

But this rush is no surprise. It comes **every day**. So we prepare:

- At 6:30 PM, start more servers according to a plan.
- Load the menus of popular restaurants into Redis before the rush.
- Do heavy work, such as reports, at night.

Autoscaling still runs in addition, for surprises. Rain and cricket finals are good examples.

**If it still becomes too much**, switch off what is less important. Hide the recommendations, or update the position on the map every 10 seconds. Ordering must work until the end.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Elasticsearch is down | Show a saved list of popular restaurants for each area |
| Redis is down | Read menus from MySQL, with a limit |
| The payment company is slow | The order waits. We ask later how the payment ended |
| The customer taps "Pay" twice | The idempotency key gives the same order back |
| The rider has an accident | Look for a new rider and tell the customer |
| No rider is found | Search a wider area, then cancel and give the money back |

**A payment without an answer** is the hardest case. We do not know whether the money was taken. Never just charge again. Ask the payment company with the same key.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Three groups: customer, restaurant, rider |
| 5 to 10 min | Maths: 100 orders and 5,000 searches per second at 8 PM |
| 10 to 20 min | Separate search from ordering |
| 20 to 35 min | Check prices again, and then the states of an order |
| 35 to 45 min | The rush, refunds and failures |

**You can save time:** "I would find riders in the same way as Uber finds drivers." Then explain it in two sentences, and use the time for what is new here.

## Spring Boot connection

Creating an order:

```java
@Service
public class OrderService {

    private final OrderRepository orders;
    private final RestaurantRepository restaurants;
    private final MenuItemRepository menu;
    private final OutboxRepository outbox;

    public OrderService(OrderRepository orders, RestaurantRepository restaurants,
                        MenuItemRepository menu, OutboxRepository outbox) {
        this.orders = orders;
        this.restaurants = restaurants;
        this.menu = menu;
        this.outbox = outbox;
    }

    @Transactional
    public Order create(long customerId, String key, NewOrder request) {
        Optional<Order> known = orders.findByCustomerIdAndIdempotencyKey(customerId, key);
        if (known.isPresent()) {
            return known.get();
        }

        if (!restaurants.isOpen(request.restaurantId())) {
            throw new RestaurantClosedException();
        }

        Order order = new Order(customerId, request.restaurantId(), key);
        for (NewOrder.Item wanted : request.items()) {
            MenuItem item = menu.findByIdAndRestaurantId(
                            wanted.itemId(), request.restaurantId())
                    .filter(MenuItem::isAvailable)
                    .orElseThrow(DishNotAvailableException::new);
            order.add(item.getId(), item.getName(), item.getPrice(), wanted.quantity());
        }

        if (order.getTotal().compareTo(request.expectedTotal()) != 0) {
            throw new PriceChangedException(order.getTotal());
        }

        orders.save(order);
        outbox.save(new OutboxMessage("order-created", order.getId()));
        return order;
    }
}
```

- The price comes from `item.getPrice()`, never from the request.
- We search with `findByIdAndRestaurantId`. Otherwise someone could order a cheap dish from another restaurant.
- For money, we use `BigDecimal` and compare with `compareTo`. With `equals`, 640.0 and 640.00 would be different.
- The quantity must be checked too. With `@Min(1)` in the request, nobody can order minus two pizzas.
- If two equal requests arrive at the same moment, the unique rule stops the second one.

Cancelling orders that wait too long:

```java
@Scheduled(fixedDelay = 10_000)
@SchedulerLock(name = "cancelOldOrders", lockAtMostFor = "PT1M")
public void cancelUnanswered() {
    Instant limit = Instant.now().minus(Duration.ofMinutes(3));
    for (Long orderId : orders.findWaitingForRestaurantSince(limit)) {
        refunds.startIfStillWaiting(orderId);
    }
}
```

`startIfStillWaiting` uses the update with the condition from above. If the restaurant was faster, nothing happens.

## Real-world example

Apps like **Zomato** and **Swiggy** have the same pattern every day: a wave at lunch, and a larger one in the evening. Rain and big cricket matches bring extra waves.

Our design is an illustration with standard parts, and not a description of their systems.

Next time you order, watch the app closely. You will see the states of our diagram: "Waiting for the restaurant", "Your food is being prepared", "On the way".

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Search in Elasticsearch | Fast search by place and dish | A second copy that is seconds old |
| Check prices when ordering | Always correct | Sometimes "The price has changed" |
| Steps through Kafka | Nobody waits for a tablet | More states to handle |
| Look for riders later | They wait less | The estimate can be wrong |
| More servers before 8 PM | Ready for the rush | Money for servers that are idle at first |

**Should you begin with microservices?** No. Begin with one well-organised app. Take search out first, because it is so different from the rest.

## Confusion trap

### Mistake 1: "The app sends the total, so use it"
**Wrong idea:** The app has already calculated the price.
**Correct idea:** Anyone can change a request. The server must read the prices itself.

### Mistake 2: "Everything must be exactly up to date"
**Wrong idea:** Search should always ask MySQL.
**Correct idea:** A rating may be 10 seconds old. Only ordering needs the exact truth.

### Mistake 3: "Autoscaling will handle dinner"
**Wrong idea:** It starts servers when they are needed.
**Correct idea:** It needs a few minutes, and by then users already see errors. Prepare for a rush that you know.

## Interview tip

**Question:** "What happens after the customer has paid?"

**A strong answer:**

> The order gets the status "waiting for restaurant", and an event goes to the restaurant's tablet. The customer does not wait for it in an open request. If the restaurant accepts, the order changes to "cooking". If it refuses or does not answer within 3 minutes, we start a refund. Each change is one update with the old status in the condition, so accepting and cancelling can never both win. A bit before the food is ready, we look for a rider.

**Follow-up questions:**

- "What if the refund fails?" Try again with the same key until it works. If it takes too long, tell a person.
- "How do you keep the search up to date?" Changes go from MySQL through Kafka to Elasticsearch, usually within seconds.
- "What if the restaurant runs out of a dish after accepting?" Let it call the customer, or give the money back for this dish.

## Key takeaways

1. There are three groups: **customer, restaurant and rider**.
2. **Search** is fast and may be seconds old. **Ordering** must be exact.
3. Never trust a **price** from the phone.
4. Save the name and the price of each dish **in the order**.
5. After the payment, use a **saga** with clear states and refunds.
6. An update that checks the old status decides who was first.
7. The rush at 1 PM and 8 PM is known, so **prepare before it starts**.
8. Reuse the design of Uber for finding riders.

## Quick check

### Why does search not use the same MySQL tables as orders?
There are 50 times more searches, and text search is slow in MySQL. It would slow down the orders.

### The app sends a total of ₹1 for a meal that costs ₹640. What happens?
The server calculates the total itself, sees the difference and refuses the order.

### Why is the price stored again in the order?
The restaurant may change its prices later, but the receipt must stay the same.

### The restaurant does not react for 3 minutes. What happens?
The order is cancelled, and the customer gets the money back.

### Why is autoscaling alone not enough at 8 PM?
New servers need a few minutes to start. The rush is known, so they should start before it.

### What stops an order from being accepted and cancelled at the same time?
Both use an update that works only if the status is still "waiting for restaurant". Only one can succeed.

## Next

**Netflix.** You have already designed YouTube. Next, you will see why a service with fewer videos and far more careful preparation leads to a different design.
