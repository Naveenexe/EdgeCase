## What and why

In the last lesson, we learned to find slow steps by measuring. Some slow steps are not caused by servers at all. They are caused by a badly designed **API**.

An API is the set of requests your server accepts. Think of a restaurant menu. It tells customers what they can order and what they will get. They do not need to know how the kitchen works.

Mobile apps and websites depend on your API. If you change it carelessly, old apps on people's phones stop working. So it is worth getting right early.

> **In one minute:** Use clear URLs and the correct HTTP methods. Return honest status codes. Send long lists in small pages. Make sure that sending the same payment twice does not charge the customer twice.

**Our system so far:** one Spring Boot server and one MySQL database. **The problem now:** how should the outside world talk to it?

## Clear URLs and methods

**REST** is a popular style for designing APIs. The main idea is simple to remember: the URL names a **thing**, and the HTTP method says what to **do** with it.

| Request | Meaning |
| :--- | :--- |
| `GET /users/42/orders` | Read the orders of user 42 |
| `POST /orders` | Create a new order |
| `PUT /orders/99` | Replace the whole of order 99 |
| `PATCH /orders/99` | Change some fields of order 99 |
| `DELETE /orders/99` | Delete order 99 |

Avoid URLs such as `/getUserOrders` or `/deleteOrder`. The method already says "get" or "delete".

### Status codes: tell the truth

A status code is a number that tells the caller what happened.

| Code | Meaning | Example |
| :--- | :--- | :--- |
| 200 | OK | Here is your order |
| 201 | Created | A new order was made |
| 400 | Bad request | The email is missing |
| 401 | I do not know who you are | Not logged in |
| 403 | I know you, but you may not do this | Not your order |
| 404 | Not found | There is no order 99 |
| 409 | Conflict | This email is already used |
| 429 | Too many requests | Slow down |
| 500 | The server failed | A bug on our side |

The codes 401, 403 and 404 follow a natural order of questions:

```mermaid
flowchart TD
    A{"Do we know who you are?"} -->|"No"| B["401: please log in"]
    A -->|"Yes"| C{"Are you allowed?"}
    C -->|"No"| D["403: not allowed"]
    C -->|"Yes"| E{"Does it exist?"}
    E -->|"No"| F["404: not found"]
    E -->|"Yes"| G["200: here it is"]
```

**What breaks if you always return 200?** An app would show "Success" when the order actually failed. Monitoring tools would also think everything is healthy.

## Long lists: send them in pages

`GET /orders` works well with 20 orders. With 1 million orders, it would load everything into memory and could crash your server.

The fix is **pagination**: send a small page at a time, such as 20 orders. There are two common ways.

### Offset pagination

You say how many rows to skip:

```sql
SELECT * FROM orders ORDER BY id DESC LIMIT 20 OFFSET 40;
```

This skips 40 rows and returns the next 20, which is page 3.

- **Good:** easy, and the user can jump to any page.
- **Bad:** slow for deep pages. With `OFFSET 500000`, MySQL reads 500,000 rows and throws them away.
- **Bad:** if a new order arrives while the user is scrolling, one order appears twice.

### Cursor pagination

You say where you stopped last time. That marker is called a **cursor**, like a bookmark:

```sql
SELECT * FROM orders WHERE id < 980 ORDER BY id DESC LIMIT 20;
```

The last order the user saw was 980, so this gives the 20 orders after it. With an index on `id`, MySQL jumps straight there.

```mermaid
flowchart TD
    A["First page: orders 1000 to 981"] -->|"last id seen: 981"| B["Ask for id below 981"]
    B --> C["Second page: orders 980 to 961"]
    C -->|"last id seen: 961"| D["Ask for id below 961"]
```

| | Offset | Cursor |
| :--- | :--- | :--- |
| Speed on deep pages | Slow | Fast |
| Jump to page 42 | Yes | No |
| New rows while scrolling | Can repeat items | No repeats |
| Best for | Admin tables | Feeds and endless scrolling |

In both cases, set a maximum page size. Otherwise someone will ask for `limit=1000000`.

## Sending the same request twice

This is one of the most important ideas in system design.

Imagine you pay ₹500 on a train:

1. Your phone sends `POST /payments`.
2. The server charges your card.
3. The train enters a tunnel, and the reply is lost.
4. The app sees no reply, so it tries again.
5. The server charges your card a second time.

You paid ₹1,000. Nobody wrote a bug. The network just lost one message.

A request is **idempotent** if doing it twice has the same effect as doing it once. A lift button is like this: pressing it five times does not call five lifts.

- `GET`, `PUT` and `DELETE` are meant to be idempotent. Deleting order 99 twice still leaves it deleted.
- `POST` is not. Two calls create two payments.

### The fix: an idempotency key

The app creates a unique ID for each payment and sends it with the request. If it has to retry, it sends the **same** ID.

```mermaid
sequenceDiagram
    participant P as Phone
    participant S as Server
    participant D as Database
    P->>S: Pay 500 (key abc-123)
    S->>D: Save key abc-123 and charge
    S--xP: Reply is lost
    P->>S: Pay 500 (key abc-123)
    S->>D: Seen abc-123 before?
    D-->>S: Yes, already paid
    S-->>P: Here is the first result
```

The second time, the server recognises the key. It does not charge again. It just returns the saved result.

**One important detail:** put a unique rule on the key in the database. Two retries can arrive at the same moment, and only the database can guarantee that just one of them is saved.

## Protect your data and your future self

### Use DTOs

A **DTO** (Data Transfer Object) is a small class with only the fields you want to send. If you return the database entity itself, you may send the password hash to the browser by mistake.

### Use versions

Put a version in the URL, such as `/api/v1/orders`. When you must make a change that would break old apps, create `/api/v2/orders` and keep v1 running for a while.

Adding a new field is usually safe. Renaming or removing a field is what breaks people.

### Use one error format

Every error should look the same, so the app needs only one piece of code to read it:

```json
{
  "code": "ORDER_NOT_FOUND",
  "message": "There is no order with id 99"
}
```

## Spring Boot connection

Here is a payment endpoint that uses these ideas:

```java
@RestController
@RequestMapping("/api/v1/payments")
public class PaymentController {

    private final PaymentService paymentService;

    public PaymentController(PaymentService paymentService) {
        this.paymentService = paymentService;
    }

    @PostMapping
    public ResponseEntity<PaymentDto> pay(
            @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody PaymentRequest request) {

        PaymentResult result = paymentService.payOnce(key, request);
        HttpStatus status = result.isNew() ? HttpStatus.CREATED : HttpStatus.OK;
        return ResponseEntity.status(status).body(result.payment());
    }
}
```

- `/api/v1/` is the version.
- `@RequestHeader("Idempotency-Key")` reads the unique ID. If it is missing, Spring returns 400.
- `@Valid` checks the input, for example that the amount is positive.
- `payOnce` is our own method. It looks for the key first, and charges only if the key is new.
- We return 201 for a new payment, and 200 when we return an old result.

One class can turn exceptions into clean errors for the whole app:

```java
@RestControllerAdvice
public class ErrorHandler {

    @ExceptionHandler(OrderNotFoundException.class)
    public ResponseEntity<ApiError> notFound(OrderNotFoundException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(new ApiError("ORDER_NOT_FOUND", ex.getMessage()));
    }
}
```

`@RestControllerAdvice` means "apply this to every controller". Now no controller needs its own `try/catch` for this error.

## Real-world example

**Stripe**, a payment company, describes this in its public documentation. Callers can send an `Idempotency-Key` header with a `POST` request. If the same key is sent again, Stripe returns the first result instead of charging again.

This matters because phones lose their connection all the time. Retrying must be safe.

## Trade-offs

| Style | Good | Bad | Use it for |
| :--- | :--- | :--- | :--- |
| **REST** | Easy to read and test, works everywhere | May return more data than you need | Public and mobile APIs |
| **GraphQL** | The app asks for exactly the fields it wants | Harder to cache and protect | Apps with many different screens |
| **gRPC** | Small and fast messages | Harder to use from a browser | Calls between your own services |

**When to choose:** start with REST. Most projects never need anything else.

## Confusion trap

### Mistake 1: "401 and 403 are the same"
**Wrong idea:** Both just mean "no access".
**Correct idea:** 401 means "I do not know who you are, please log in". 403 means "I know who you are, and you are not allowed".

### Mistake 2: "Returning the entity saves time"
**Wrong idea:** DTOs are extra work for nothing.
**Correct idea:** Entities can leak private fields. They also tie your API to your tables, so renaming a column would break the app.

### Mistake 3: "Retrying a POST is safe"
**Wrong idea:** If there was no reply, the server did nothing.
**Correct idea:** The work may be done and only the reply lost. Use an idempotency key.

## Interview tip

**Question:** "How do you make sure a customer is not charged twice?"

**A strong answer:**

> The app creates a unique idempotency key for each payment and sends it in a header. The server saves that key with the payment, and the database has a unique rule on it. If the reply is lost and the app retries with the same key, the server finds the saved payment and returns that result instead of charging again. The unique rule also protects us if two retries arrive at the same moment.

**Follow-up questions:**

- "Offset or cursor pagination?" Cursor for feeds and large tables, offset when users must jump to a page.
- "How do you change an API without breaking old apps?" Only add fields. For bigger changes, create a new version.
- "What does 429 mean?" The caller sent too many requests. You will learn how to do this in the Rate Limiter case study.

## Key takeaways

1. The URL names a thing, and the HTTP method says what to do with it.
2. Return honest status codes. Never send 200 for an error.
3. **401** means not logged in. **403** means not allowed.
4. Always return long lists in pages, with a maximum size.
5. **Cursor** pagination stays fast on huge tables. **Offset** lets users jump to a page.
6. `POST` is not safe to repeat. Use an **idempotency key** for payments and orders.
7. Return **DTOs**, not database entities.
8. Add a version, and use one format for all errors.

## Quick check

### What is wrong with the URL `/getUserOrders?id=42`?
The word "get" is already said by the HTTP method. A clearer URL is `GET /users/42/orders`.

### A logged-in user opens another person's order. Which status code fits?
403, because we know who they are but they are not allowed to see it. Some APIs return 404 to hide that the order exists.

### Why is `OFFSET 500000` slow?
MySQL reads 500,000 rows and throws them away before it finds the ones you want.

### What does idempotent mean?
Doing it twice has the same effect as doing it once. Pressing a lift button many times still calls one lift.

### Why must the idempotency key be unique in the database?
Two retries can arrive at the same moment. The database guarantees that only one is saved, even if both checks happen together.

### Why return a DTO instead of an entity?
It sends only the fields you choose, so private data stays private. It also lets you change your tables without breaking the API.

## Next

**Load Balancers.** Our API is well designed, but it still runs on one server. If that server stops, everything stops. Next, you will learn how to share the work between several servers.
