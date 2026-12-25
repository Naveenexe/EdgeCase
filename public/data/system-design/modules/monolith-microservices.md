## What and why

In Stages 1 and 2, we learned how to handle more users and more data. Now a different kind of growth causes trouble: **more programmers**.

Our shop is one Spring Boot app. It has users, products, orders and payments, all in one project. With 5 developers, this was lovely. Now there are 60:

- A small change to the search page means releasing the whole shop.
- A memory bug in the reports crashes the checkout.
- Two teams change the same class, and one team breaks the other's work.

People say, "Let's use microservices!" Is that the right answer? Sometimes. This lesson shows you how to decide.

> **In one minute:** A monolith is one app that does everything. Microservices are many small apps, each with its own database. Microservices let teams work independently, but add many new problems. Start with one well-organised app, and split it only for a clear reason.

## Three ways to organise an app

Think of restaurants.

### 1. The messy monolith

One big kitchen. Every cook uses the same pots and takes ingredients from anyone's shelf. It works with three cooks. With thirty, it is chaos.

In code, any class can call any other class and read any table.

### 2. The modular monolith

Still one building, but with clear stations: grill, salad and dessert. If the grill needs a salad, it **asks** the salad station. It does not take things from its fridge.

In code, there is still one app and one release. But orders may use payments only through a clear entrance, such as `PaymentService`. They never touch the payment tables.

### 3. Microservices

Separate shops in the city: a pizza shop, a salad shop and a bakery. Each one has its own kitchen, opening hours and staff.

In code, each service is its own app with its **own database**. They talk over the network.

```mermaid
flowchart TD
    subgraph M["Modular monolith: one app"]
        O["Orders"] --> P["Payments"]
        O --> S["Stock"]
    end
    M --> D[("One database")]
```

```mermaid
flowchart TD
    O["Order service"] --> OD[("Order DB")]
    O -->|"Network call"| P["Payment service"]
    P --> PD[("Payment DB")]
    O -->|"Network call"| S["Stock service"]
    S --> SD[("Stock DB")]
```

## What changes when you split?

The code may look almost the same. But one thing is very different: a method call becomes a **network call**.

| | Inside one app | Between services |
| :--- | :--- | :--- |
| Time for a call | Less than 0.001 ms | About 1 to 50 ms |
| Can the call get lost? | No | Yes |
| Undo everything on an error | `@Transactional` | You need a saga |
| Join orders and users | One SQL `JOIN` | Two calls, then combine in code |
| Find a bug | One log | Logs from many services |
| Number of things to run | 1 | 10, 50 or more |

You already know the solutions for most of these problems. Sagas, outboxes and idempotency are from Stage 2. But look at the cost: **every one of them is extra work that a monolith does not need.**

### What do you gain?

- **Independent releases:** the search team can release ten times a day without asking anyone.
- **Independent scaling:** if video processing needs 20 servers and login needs 2, you can do exactly that.
- **Separate failures:** if recommendations crash, checkout can continue, **if** you wrote it to handle that.
- **Different tools:** one team may use Python for machine learning.

The first one is usually the real reason. Microservices mostly solve a **people** problem.

## The worst of both worlds

Suppose you split the app, but:

- All services read the same database tables.
- To release the order service, you must release payments and stock on the same day.
- If one service is down, all of them are down.

This is called a **distributed monolith**. You pay the full price of microservices and get none of the benefits.

Two simple tests can tell you if you have one:

1. Can I release this service **alone**?
2. Does any other service read **my** tables directly?

The answers should be yes and no.

### Why must each service have its own database?

Imagine that the report team reads your `orders` table directly. Next month, you rename a column. Their service breaks, and you did not even know they used it.

If they have to ask your API instead, you can change your tables freely. You only need to keep the API the same.

## How to split, if you must

Do not rewrite everything at once. A big rewrite takes years, and the old system keeps changing in the meantime.

There is a safer method called the **strangler fig**. It is named after a plant that slowly grows around a tree until it replaces it.

1. **Tidy up first.** Make clear modules inside the monolith.
2. **Pick one part** with a real reason to leave, such as image processing, which uses all the CPU.
3. **Build it** as a new service with its own database.
4. **Put a router in front.** Send 5% of the traffic to the new service, then 50%, then 100%.
5. **Delete the old code.** Then choose the next part, or stop.

```mermaid
flowchart TD
    U["Users"] --> R["Router"]
    R -->|"/images"| N["New image service"]
    R -->|"Everything else"| M["Old monolith"]
    N --> ND[("Image DB")]
    M --> MD[("Old DB")]
```

If something goes wrong, the router sends the traffic back to the old code. You are never more than one step away from safety.

## Spring Boot connection

You can start today, without any microservices. Organise your project by **business area**, not by type of class.

Many beginners do this:

```java
com.myshop.controller   // all controllers
com.myshop.service      // all services
com.myshop.repository   // all repositories
```

To change one thing about orders, you must open every package. And any service can use any repository.

This is better:

```java
com.myshop.order
    OrderController     // package-private
    OrderService        // public: the entrance to this module
    OrderRepository     // package-private: hidden from others
    Order               // package-private

com.myshop.payment
    PaymentService      // public
    PaymentRepository   // package-private
```

In Java, a class without `public` can be used only inside its own package. So the compiler itself stops other modules from using `OrderRepository`.

Also avoid links between entities of different modules:

```java
@Entity
class Order {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private Long userId;   // Just the ID, not @ManyToOne User
}
```

If `Order` holds only the user's ID, the two modules can be separated later without much pain.

**Spring Modulith** is an official Spring project that helps with this. It can test that modules do not use each other's private parts.

## Real-world example

**Amazon** and **Netflix** are famous for their microservices, and both have spoken about it publicly. But remember two things:

1. They **began** with large, single apps. They split them when they had grown a lot.
2. They have thousands of engineers, and many of them build tools only for running these services.

**Shopify** has written about the other way. It kept its main system as one large app and worked on giving it clear modules inside.

Both ways can work for very large companies. The right question is not "What do big companies do?" but "What problem do **we** have?"

## Trade-offs

| | Modular monolith | Microservices |
| :--- | :--- | :--- |
| Start a new project | Fast | Slow |
| Speed of calls | Very fast | Slower |
| Transactions | Easy | Hard |
| Many teams | They must coordinate | They work alone |
| Scaling | The whole app | Each part |
| Running it | One thing | Many things, plus tools |

A simple guide:

| Your situation | Choose |
| :--- | :--- |
| A new product or a small team | Modular monolith |
| One part needs very different hardware | Take out that one part |
| Many teams block each other every week | Split step by step |

## Confusion trap

### Mistake 1: "Microservices are faster"
**Wrong idea:** Smaller apps mean quicker answers.
**Correct idea:** Network calls are much slower than method calls. One request is often **slower** after splitting. What becomes faster is the work of large teams.

### Mistake 2: "Big companies use them, so we should start with them"
**Wrong idea:** Copy Netflix from day one.
**Correct idea:** At the start, you do not know where the right borders are. Moving code between packages is easy. Moving it between services is hard.

### Mistake 3: "Sharing one database is fine"
**Wrong idea:** Separate apps are enough.
**Correct idea:** If services share tables, no team can change them safely. Each service should own its data.

### Mistake 4: "A monolith cannot scale"
**Wrong idea:** One app means one server.
**Correct idea:** You can run many copies of a monolith behind a load balancer. That is what we did in Stage 1.

## Interview tip

**Question:** "Would you use microservices for this system?"

**A strong answer:**

> I would start with a modular monolith. It is quicker to build, calls are fast, and transactions are easy. I would keep clear modules, so that each one could become a service later. I would split out a part when there is a good reason, for example when it needs very different scaling, or when several teams block each other's releases. Each service would then own its database, and I would move step by step, with a router in front.

**Follow-up questions:**

- "What is a distributed monolith?" Services that must be released together or share tables. You get the costs without the benefits.
- "How big should a service be?" It should match one business area and one team. The number of lines does not matter.
- "How do you do transactions across services?" With a saga and an outbox.

## Key takeaways

1. A **monolith** is one app with one release.
2. A **modular monolith** is one app with clear borders inside.
3. **Microservices** are separate apps, each with its own database.
4. Splitting turns method calls into slow, unreliable network calls.
5. The main benefit is that teams can release independently.
6. Avoid the **distributed monolith**: test whether you can release each service alone.
7. Split step by step, with a router in front. Do not rewrite everything.
8. For a new project, start with a modular monolith.

## Quick check

### What is the difference between a modular monolith and microservices?
A modular monolith is one app with clear parts inside. Microservices are separate apps that talk over the network.

### Why is one request often slower with microservices?
Method calls inside one app take almost no time. Network calls take milliseconds, and there may be several.

### Two services read the same table. Why is that a problem?
If one team changes the table, the other service breaks. Each service should own its data.

### All services must be released on the same day. What is this called?
A distributed monolith. It has the costs of microservices without the main benefit.

### How do you move from a monolith to services safely?
One part at a time. Put a router in front and send a little traffic to the new service first.

### Can a monolith run on ten servers?
Yes. Run ten copies behind a load balancer, as long as the app is stateless.

## Next

**Service Discovery.** Suppose you now have an order service and three copies of a payment service. Their addresses change all the time. Next, you will learn how services find each other.
