## What and why

In the last lesson, we designed a clean API. But it still runs on **one** Spring Boot server.

Suppose that server can handle 1,000 requests per second, and 2,000 arrive. Half of them must wait, and many will fail. There is a second problem too: if the server crashes, the whole site is down.

There are two ways to handle more traffic:

| | Vertical scaling | Horizontal scaling |
| :--- | :--- | :--- |
| What you do | Buy a bigger server | Add more servers |
| Compare it to | A stronger waiter | More waiters |
| Limit | Every machine has a maximum size | You can keep adding |
| If one machine fails | Everything stops | The others keep working |

Horizontal scaling sounds better, but it raises a question: when a request arrives, **which server should take it?** That is the job of a load balancer.

> **In one minute:** A load balancer stands in front of several servers and shares the requests between them. It also checks which servers are healthy, and stops using the ones that are not.

## How it works

Think of the person at the door of a busy restaurant. They greet every guest and choose a table, so that no single waiter gets everyone. Guests do not choose their own waiter.

```mermaid
flowchart TD
    U["Users"] --> LB["Load balancer"]
    LB --> S1["Server 1"]
    LB --> S2["Server 2"]
    LB --> S3["Server 3"]
    S1 --> DB[("MySQL")]
    S2 --> DB
    S3 --> DB
```

1. DNS now gives users the address of the load balancer, not of a server.
2. The load balancer receives the request.
3. It picks a healthy server and passes the request on.
4. The server does the work and replies through the load balancer.

With 2,000 requests per second and 3 servers, each one gets about 667. That is safely below its limit of 1,000.

### Is the load balancer itself a weak point?

Yes. If there is only one and it fails, nobody can reach any server. A part like this is called a **single point of failure**.

So we run at least two. One works, and the other stands by to take over. Cloud load balancers, such as those from AWS, do this for you.

## How does it choose a server?

### Round robin

Take turns: server 1, 2, 3, then 1 again.

- **Good:** easy and fair when all requests are similar.
- **Bad:** it does not notice if one server is stuck with slow work.

### Weighted round robin

Like taking turns, but stronger servers get more turns. If server 1 is three times as powerful, it gets 3 requests for every 1 that server 2 gets.

- **Good:** works with servers of different sizes.
- **Bad:** it still does not notice slow work.

### Least connections

Send the request to the server with the fewest requests in progress.

| Server | Requests in progress |
| :--- | :--- |
| Server 1 | 100 |
| Server 2 | 50 |
| Server 3 | 10, so it gets the next one |

- **Good:** works well when some requests are slow, such as creating a PDF, and others are quick.
- **Bad:** slightly more work for the load balancer.

### IP hash

Use the user's IP address to choose a server, so the same user keeps going to the same one.

- **Good:** helps old apps that keep user data in one server's memory.
- **Bad:** the load may be uneven. If that server fails, its users lose that data.

**Which should you pick?** Round robin is a good start. Use least connections if your requests take very different amounts of time.

## Health checks

How does the load balancer know that a server is broken? It keeps asking.

Every few seconds, it calls an address such as `/actuator/health` on each server. If a server fails several times in a row, it stops receiving requests. When it starts answering again, it comes back.

```mermaid
sequenceDiagram
    participant L as Load balancer
    participant A as Server 1
    participant B as Server 2
    L->>A: Are you healthy?
    A-->>L: Yes
    L->>B: Are you healthy?
    B--xL: No answer
    L->>B: Are you healthy?
    B--xL: No answer
    Note over L,B: Stop sending requests to Server 2
    L->>A: All requests go here for now
```

Why wait for several failures? One slow answer may be bad luck. If you removed a server after a single miss, healthy servers would keep dropping out.

**A useful bonus:** you can release a new version with no downtime. Take one server out, update it, check that it is healthy, and put it back. Then do the next one.

**Leave some spare room.** Suppose 3 servers each run at 90% of their limit. If one fails, the other two would need to run at 135%. They would fail too.

## Two kinds: Layer 4 and Layer 7

These names come from a standard way of describing networks in layers.

| | Layer 4 | Layer 7 |
| :--- | :--- | :--- |
| What it looks at | Address and port only | The whole HTTP request |
| Compare it to | A postman reading the envelope | An assistant who opens the letter |
| Can it send `/images` and `/orders` to different servers? | No | Yes |
| Speed | Faster | A little slower |
| AWS example | Network Load Balancer | Application Load Balancer |

For web apps, Layer 7 is the usual choice. It can also handle HTTPS for you, so your servers do not have to. This is called **TLS termination**.

## The new problem: users get logged out

We solved the traffic problem, but created a new one. Follow this user:

1. The user logs in. The request goes to server 1, which keeps "user 42 is logged in" in its own memory.
2. The user clicks Profile. This time the request goes to server 3.
3. Server 3 knows nothing about user 42 and says "please log in".

The servers do not share memory. An app that keeps user data in one server's memory is called **stateful**.

The fix is to make the servers **stateless**. That means any server can handle any request, because nothing important is stored inside one server. There are two common ways:

- **Shared session:** keep logins in a shared place, such as Redis. Every server looks there.
- **Token:** give the user a signed token, such as a **JWT**. The user sends it with every request, and any server can check the signature.

```mermaid
flowchart TD
    U["User 42 with a token"] --> LB["Load balancer"]
    LB --> S1["Server 1 checks the token"]
    LB --> S3["Server 3 checks the token"]
    S1 --> R["Both know it is user 42"]
    S3 --> R
```

Uploaded files have the same problem. Do not save them on one server's disk. Use shared storage, which you will learn about in the Object Storage lesson.

## Spring Boot connection

```properties
# Finish current requests before stopping
server.shutdown=graceful
spring.lifecycle.timeout-per-shutdown-phase=30s

# The load balancer calls /actuator/health
management.endpoints.web.exposure.include=health

# Trust the headers added by the load balancer
server.forward-headers-strategy=framework
```

- `graceful` lets a server finish its work before it stops, so users do not see errors during a release.
- `forward-headers-strategy` matters because every request now comes from the load balancer. The real user's address and the original `https` are passed along in special headers.

**Be careful:** turn that last one on only when a trusted load balancer sits in front. Otherwise anyone could send fake headers.

To stop Spring Security from keeping logins in memory:

```java
@Bean
SecurityFilterChain security(HttpSecurity http) throws Exception {
    return http
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(a -> a.anyRequest().authenticated())
            .oauth2ResourceServer(o -> o.jwt(Customizer.withDefaults()))
            .build();
}
```

- `STATELESS` means "do not create a login session on this server".
- `oauth2ResourceServer` with `jwt` checks the token that comes with every request. It needs the `spring-boot-starter-oauth2-resource-server` dependency, plus a setting that says who issues the tokens.

## Real-world example

Common load balancers are **Nginx**, **HAProxy** and the **AWS Application Load Balancer**. A typical cloud setup looks like this:

1. DNS points to an AWS load balancer.
2. The load balancer runs in two or more separate data centres.
3. Your servers are spread across the same data centres.
4. If one data centre loses power, health checks fail there, and all traffic goes to the others.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Handles more users | One more part to run and pay for |
| One server can fail without downtime | Your app must be stateless |
| Releases without downtime | Each request takes one extra step |

**When do you need it?** When one server is not enough, or when downtime is not acceptable. Many teams run two servers mainly for safety, even with low traffic.

**What it does not fix:** the database. All the servers still share one MySQL.

## Confusion trap

### Mistake 1: "Five servers make my app five times faster"
**Wrong idea:** Adding servers fixes every speed problem.
**Correct idea:** It helps only when the servers are the bottleneck. If MySQL is slow, five servers just wait for it together.

### Mistake 2: "A load balancer means we can never go down"
**Wrong idea:** With a load balancer, we are safe.
**Correct idea:** A single load balancer can fail too. Run a second one, and spread your servers across data centres.

### Mistake 3: "Sticky sessions solve the login problem"
**Wrong idea:** Keep sending each user to the same server, and all is well.
**Correct idea:** It works until that server stops. Then all of its users are logged out. Shared sessions or tokens are safer.

## Interview tip

**Question:** "Your site gets twice the traffic one server can handle. What do you do?"

**A strong answer:**

> I would run several copies of the app behind a load balancer. I would first make the app stateless, so any server can handle any request, with logins in Redis or in a signed token. The load balancer checks each server's health and removes the ones that fail. I would start with round robin, and use least connections if some requests are much slower. I would also make sure the load balancer has a standby. After that, I would watch the database, because it is likely to be the next bottleneck.

**Follow-up questions:**

- "What if a server fails in the middle of a request?" That request fails, and the client may retry. This is why safe retries matter.
- "Layer 4 or Layer 7?" Layer 7 for normal web apps, because it can read URLs. Layer 4 for very high speed or non-HTTP traffic.

## Key takeaways

1. A **load balancer** shares requests between several servers.
2. **Horizontal scaling** adds servers. **Vertical scaling** buys a bigger one.
3. **Round robin** takes turns. **Least connections** picks the least busy server.
4. **Health checks** remove broken servers automatically.
5. The load balancer needs a standby, or it becomes a single point of failure.
6. Servers must be **stateless**. Keep logins in Redis or in a token.
7. Keep spare capacity, so the others can cope when one server fails.
8. It scales your app servers, not your database.

## Quick check

### What is the difference between vertical and horizontal scaling?
Vertical means a bigger server. Horizontal means more servers.

### Server 1 has 100 requests in progress and server 2 has 5. Which gets the next one with least connections?
Server 2, because it has fewer requests in progress.

### How does the load balancer know that a server is broken?
It calls a health address every few seconds. After several failures in a row, it stops using that server.

### Why might users be logged out after you add a second server?
The login was saved in the first server's memory. The second server knows nothing about it.

### What does stateless mean?
The server keeps nothing important about the user in its own memory, so any server can handle any request.

### Will a load balancer fix a slow database?
No. All the servers still use the same database, and more servers may send it even more work.

## Next

**Caching and Redis.** We now have many servers but still one MySQL, and it is getting crowded. Next, you will learn how to answer most reads without asking the database at all.
