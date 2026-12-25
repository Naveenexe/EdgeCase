## What and why

In the last lesson, our services learned to find each other. Now look at it from the outside. A mobile app needs users, orders, products and payments, and each is a separate service.

**First idea:** let the app call every service directly. Then:

- The app must know 4 addresses, or 20. If we split a service later, old apps on people's phones break.
- Every service must check logins, limit requests and handle HTTPS. We write the same code 20 times.
- All of our services are open to the internet. Attackers have 20 doors to try.

> **In one minute:** An API gateway is one front door for all your services. The app talks only to the gateway. It checks who you are, limits how much you ask and sends each request to the right service.

Think of the reception desk in a large office building. The receptionist checks your ID, gives you a visitor badge and says, "Payments? Third floor." You do not walk around the building trying doors.

## How it works

```mermaid
flowchart TD
    A["Mobile app and website"] --> G["API gateway"]
    G -->|"/api/users"| U["User service"]
    G -->|"/api/orders"| O["Order service"]
    G -->|"/api/payments"| P["Payment service"]
```

Let's follow one request, `GET /api/orders/99`:

1. **Is it asking too often?** The gateway counts requests for each user. Above the limit, it answers `429`.
2. **Who is it?** The gateway checks the token. If it is missing or false, it answers `401`.
3. **Add a request ID.** This is a unique label, so that we can follow the request later in the logs.
4. **Where should it go?** The path begins with `/api/orders`, so it goes to the order service.
5. **Send back the answer.**

```mermaid
sequenceDiagram
    participant A as App
    participant G as Gateway
    participant O as Order service
    A->>G: GET /api/orders/99 and a token
    Note over G: Limit OK, token OK
    G->>O: GET /orders/99 for user 42
    Note over O: Does order 99 belong to user 42?
    O-->>G: Order 99
    G-->>A: Order 99
```

Look at the note at the order service. It is very important, and we will come back to it.

## What belongs in the gateway?

A good rule: only things that are the **same for every service**.

| Yes | No |
| :--- | :--- |
| Send requests to the right service | Calculate a discount |
| Check that the token is valid | Decide whether an order may be cancelled |
| Limit the number of requests | Read the orders table |
| Handle HTTPS | Send emails |
| Add a request ID and write logs | Any business rule |

**What breaks if you put business rules there?** Every team must change the gateway for its own features. Teams wait for each other again, and one bug stops the whole shop. You have built a new monolith, right at the front door.

## Checking a login is not enough

This is where many real data leaks come from.

The gateway knows that you are **user 42**. But it does not know who owns order 99. Only the order service knows that.

- **Gateway:** "Is this a real, logged-in user?" This is **authentication**.
- **Order service:** "May this user see this order?" This is **authorization**.

If the order service trusts the gateway and skips its own check, user 42 can open `/api/orders/100` and see a stranger's order.

**Remember:** the receptionist checks your badge at the entrance. But each office still decides who may open its own cupboard.

Services should also accept requests only from inside your network. Otherwise someone could go around the gateway.

## Gateway or load balancer?

They look similar, because both pass requests on. But they answer different questions:

| | Load balancer | API gateway |
| :--- | :--- | :--- |
| Question | Which **copy** of this service? | Which **service**? |
| Example | Order server 1, 2 or 3 | Orders or payments |
| Knows about users | Usually not | Yes |
| Limits requests per user | Usually not | Yes |

Most systems have both. A load balancer stands in front of several gateways, and each gateway sends requests to services, which have several copies too:

```mermaid
flowchart TD
    A["App"] --> LB["Load balancer"]
    LB --> G1["Gateway 1"]
    LB --> G2["Gateway 2"]
    G1 --> O["Order service: 3 copies"]
    G2 --> O
    G1 --> P["Payment service: 2 copies"]
    G2 --> P
```

**Why two gateways?** Because everything passes through them. If you had only one and it failed, the whole shop would be closed, even though every service is healthy.

## Different apps need different data

The website shows an order with full details, about 4 KB of data. The mobile app shows a small card and needs only the status and the total.

If both get the same answer, the phone downloads a lot that it never shows. This is slow on a weak connection.

One solution is a small backend for each kind of app: one for mobile and one for web. This is called **Backend for Frontend**, or **BFF**. The mobile team can shape its own answers without disturbing the web team.

- **Good:** each app gets exactly what it needs, often with one call instead of four.
- **Bad:** more programs to build and run. Do this only when the apps are really different.

## Spring Boot connection

**Spring Cloud Gateway** is a gateway that you build as a small Spring Boot app. The routes go into a settings file:

```yaml
spring:
  cloud:
    gateway:
      routes:
        - id: orders
          uri: http://order-service:8080
          predicates:
            - Path=/api/orders/**
          filters:
            - StripPrefix=1
        - id: payments
          uri: http://payment-service:8080
          predicates:
            - Path=/api/payments/**
          filters:
            - StripPrefix=1
```

- `predicates` say **when** the route is used. Here, it depends on the path.
- `uri` says **where** the request goes.
- `StripPrefix=1` removes the first part of the path. So `/api/orders/99` arrives as `/orders/99`.

**Check your version:** in newer releases, the library has a new name, and these settings are under `spring.cloud.gateway.server.webflux`. The ideas are the same.

A filter that runs for every request can add the request ID:

```java
@Component
public class RequestIdFilter implements GlobalFilter, Ordered {

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        ServerHttpRequest request = exchange.getRequest().mutate()
                .header("X-Request-Id", UUID.randomUUID().toString())
                .build();
        return chain.filter(exchange.mutate().request(request).build());
    }

    @Override
    public int getOrder() {
        return -1;   // Run early
    }
}
```

- `GlobalFilter` means "for all routes".
- `Mono` belongs to **reactive** programming, where a thread does not wait for a slow answer. So one gateway can hold many open requests with few threads.
- **Never** use normal blocking code here, such as a JPA query. It would stop those few threads, and the whole gateway would freeze.

You do not have to write your own gateway. Ready-made ones, such as **Kong**, **Envoy** and **AWS API Gateway**, are very common.

## Real-world example

**Netflix** built a gateway called **Zuul** and shared it publicly. It stands in front of the company's many services and handles things such as routing and security.

An illustrative food delivery app shows how useful a gateway is on a busy evening:

1. A badly written script sends 500 requests per second from one account. The gateway answers `429`, and the services never notice.
2. The team tries a new version of the order service. The gateway sends 5% of the users there.
3. The new version has a bug. The gateway sends everyone back to the old one within seconds.

Nobody had to update the mobile app.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| One address for all apps | One more step for every request |
| Security checks in one place | If it fails, everything fails |
| You can change services freely | It can fill up with business rules |
| Easy to test new versions | One more thing to run |

**When to use it:** when you have several services, or several kinds of apps.

**When not to:** when you have one Spring Boot app. Spring Security and a load balancer already do the job.

## Confusion trap

### Mistake 1: "The gateway checks the login, so services are safe"
**Wrong idea:** Services can trust every request.
**Correct idea:** The gateway knows **who** you are, not **what you own**. Each service must check that itself.

### Mistake 2: "The gateway is a good place for shared logic"
**Wrong idea:** Put the discount rules there, so all services can use them.
**Correct idea:** Business rules belong in services. Keep the gateway small.

### Mistake 3: "With a gateway, I do not need a load balancer"
**Wrong idea:** One replaces the other.
**Correct idea:** You run several gateways, and something must share requests between them.

## Interview tip

**Question:** "Why would you put an API gateway in front of your microservices?"

**A strong answer:**

> It gives all clients one address, so I can split or move services without changing the apps. It also handles things that every service needs, such as checking tokens, limiting requests, HTTPS and request IDs. I would keep business rules out of it. Each service must still check whether the user owns the data. Since all traffic passes through the gateway, I would run several copies behind a load balancer.

**Follow-up questions:**

- "How is it different from a load balancer?" A load balancer picks a copy. A gateway picks a service and understands users.
- "What if one service behind it is slow?" Use a timeout and a circuit breaker, so waiting requests do not pile up. Stage 4 explains both.
- "What is a BFF?" A small backend for one kind of app, such as mobile.

## Key takeaways

1. An **API gateway** is one front door for all services.
2. It sends requests to the right service, checks tokens and limits requests.
3. Put only shared, technical work in it. Never business rules.
4. The gateway checks **who you are**. The service checks **what you may do**.
5. A load balancer picks a **copy**. A gateway picks a **service**.
6. Run at least two gateways, because everything depends on them.
7. A **BFF** gives each kind of app its own answers.

## Quick check

### Why should a mobile app not call 20 services directly?
It would have to know all the addresses, and every change to a service could break old apps.

### The gateway checked the token. Must the order service still check anything?
Yes. It must check that the order belongs to this user.

### Where should the rule "10% off on Fridays" live?
In a service, not in the gateway. It is a business rule.

### What is the difference between a gateway and a load balancer?
The gateway chooses which service gets the request. The load balancer chooses which copy.

### Why do you need more than one gateway?
All traffic passes through it. If the only one fails, nobody can use any service.

## Next

**Service Communication and Feign Client.** Requests can now get in from outside. Next, you will learn how services should talk to each other on the inside, and why long chains of calls are dangerous.
