## What and why

In the last lesson, we split payments into its own service. The order service must now call it over the network. But at which address?

**First idea:** write the address in a settings file.

```properties
payment.url=http://10.0.1.15:8080
```

It works until Tuesday night. Then:

- The payment server crashes. A new one starts, with the address `10.0.1.88`.
- Traffic grows, so two more copies start, with two more addresses.

The order service still calls `10.0.1.15`, where nobody is listening. Every payment fails until a person changes the file and restarts the app.

> **In one minute:** Servers come and go, and their addresses change. Service discovery is a phone book that is always up to date. Services are listed by name. When you need one, you ask for "payment-service" and get an address that works now.

Think of a contact in your phone. You tap "Mum", not a number. If she gets a new number, you update the contact once, and you still tap "Mum".

## How it works

The phone book is called a **service registry**. Here is what happens:

1. **Register:** a new payment server starts and says, "I am payment-service, at 10.0.1.88."
2. **Heartbeat:** it says "I am still here" every few seconds. You know this word from the Consensus lesson.
3. **Look up:** the order service asks, "Where is payment-service?" It gets a list of all working copies.
4. **Leave:** when a server stops normally, it says goodbye. If it crashes, its heartbeats stop, and the registry removes it after a while.

```mermaid
sequenceDiagram
    participant P as Payment server
    participant R as Registry
    participant O as Order service
    P->>R: I am payment-service at 10.0.1.88
    loop Every few seconds
        P->>R: I am still here
    end
    O->>R: Where is payment-service?
    R-->>O: 10.0.1.88 and 10.0.1.89
    O->>P: Please charge 500
```

Nobody edits a file. New servers appear in the list by themselves.

## Who chooses the server?

The registry gives a list, but one server must be chosen. There are two ways.

### Way 1: the caller chooses

The order service gets the whole list, keeps a copy in memory, and picks one itself. This is called **client-side discovery**.

It is like having a restaurant guide. You look at the list and choose yourself.

- **Good:** the call goes straight to the server. There is nothing in the middle.
- **Bad:** every service needs a special library. If you use Java, Python and Go, you need three.
- **Example:** Netflix **Eureka** with Spring Cloud LoadBalancer.

### Way 2: someone else chooses

The order service calls one fixed name, such as `http://payment-service`. Something in the middle picks a working server. This is called **server-side discovery**.

It is like calling a taxi company. You do not choose the driver. They send one.

- **Good:** the caller needs no special library. It works with any language.
- **Bad:** the platform must provide it, and there is one more thing between you and the server.
- **Example:** a **Kubernetes Service**, or a cloud load balancer.

```mermaid
flowchart TD
    subgraph A["The caller chooses"]
        O1["Order service has the list"] --> P1["Payment server 2"]
    end
    subgraph B["The platform chooses"]
        O2["Order service"] --> K["payment-service (fixed name)"]
        K --> P2["Payment server 2"]
    end
```

| | Caller chooses | Platform chooses |
| :--- | :--- | :--- |
| Special library | Yes | No |
| Languages | One library for each | Any |
| Extra step | No | Yes, but a small one |
| Common with | Eureka | Kubernetes |

## Kubernetes already does this

In Kubernetes, you create a **Service** with a name. Kubernetes gives it a fixed address and a DNS name. Behind it, Kubernetes keeps a list of the pods that are ready. A **pod** is one running copy of your app.

So in your code, you write `http://payment-service:8080`, and that is all.

**If you use Kubernetes, you usually do not need Eureka.** You would have two phone books, and they could disagree.

## The phone book is always a little late

Suppose a payment server loses power at second 0:

1. It cannot say goodbye.
2. The registry waits for missing heartbeats before it removes the server. Depending on the settings, this may take 10 to 90 seconds.
3. Until then, callers still get the dead address.

```mermaid
flowchart TD
    A["Second 0: the server loses power"] --> B["It is still in the list"]
    B --> C["Some calls go to it and fail"]
    C --> D["Heartbeats are missing"]
    D --> E["Second 30: removed from the list"]
    E --> F["All calls go to working servers"]
```

Why not remove it after one missing heartbeat? Because one message can get lost easily. Healthy servers would then disappear from the list all the time.

So discovery alone is not enough. The caller also needs:

- A short **timeout**, so it does not wait for a dead server.
- A **retry** on a different server, if the request is safe to repeat.

You will learn both properly in Stage 4.

### What if the registry itself fails?

- Run at least **three** copies of it.
- Callers keep the last list in memory, so they can continue for some time with what they know.

The list slowly gets old, but an old phone book is much better than none.

### An old trap: Java remembers addresses

Java can keep the answer of a DNS lookup in memory. If the address changes, your app may use the old one for a while. This is why a fixed address in front, like the one a Kubernetes Service has, is helpful: the name always gives the same address.

## Spring Boot connection

### With Kubernetes

You need no extra library. Put the name in your settings:

```properties
payment.base-url=http://payment-service:8080
```

And use it:

```java
@Configuration
public class PaymentClientConfig {

    @Bean
    RestClient paymentClient(RestClient.Builder builder,
                             @Value("${payment.base-url}") String baseUrl) {
        return builder.baseUrl(baseUrl).build();
    }
}
```

On your laptop, you can set the same property to `http://localhost:8081`. The code stays the same.

### With Eureka

The payment service needs `spring-cloud-starter-netflix-eureka-client`, and a name:

```properties
spring.application.name=payment-service
eureka.client.service-url.defaultZone=http://eureka:8761/eureka/
```

It registers by itself when it starts.

The order service marks its HTTP client with `@LoadBalanced`:

```java
@Configuration
public class DiscoveryConfig {

    @Bean
    @LoadBalanced
    RestClient.Builder loadBalancedBuilder() {
        return RestClient.builder();
    }
}
```

Now it can use the **name** instead of an address:

```java
@Service
public class PaymentGateway {

    private final RestClient client;

    public PaymentGateway(@LoadBalanced RestClient.Builder builder) {
        this.client = builder.baseUrl("http://payment-service").build();
    }

    public PaymentResult charge(PaymentRequest request) {
        return client.post()
                .uri("/payments")
                .body(request)
                .retrieve()
                .body(PaymentResult.class);
    }
}
```

- `payment-service` is not a real internet name. Spring sees it, looks in the Eureka list and picks a server.
- Without `@LoadBalanced`, Java would search for a computer with that name and fail.

## Real-world example

**Netflix** built Eureka for its own services in the Amazon cloud and shared it with everyone. At that time, tools like Kubernetes did not exist yet, so many Spring teams used Eureka.

Today, many new projects run on Kubernetes and use its built-in Services. You will still meet Eureka in existing company projects and in interviews. So it is good to understand both.

An illustrative sale day shows why this matters:

1. In the morning, there are 3 payment servers.
2. At noon, traffic rises, and 9 more start. Each one is in the list within seconds.
3. The order service uses all 12, and nobody has changed any settings.
4. At night, 9 are stopped. Each says goodbye first, so no call fails.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| New servers are used automatically | One more important part to keep running |
| Broken servers are removed | The list is always a little late |
| No addresses in settings files | More to understand when something fails |

**When do you need it?** When you have several services, or servers that come and go by themselves.

**When not?** For one app and one database, a normal setting with a DNS name is enough.

## Confusion trap

### Mistake 1: "The registry removes a dead server at once"
**Wrong idea:** With discovery, calls never fail.
**Correct idea:** It takes some seconds to notice a crash. Use timeouts and safe retries as well.

### Mistake 2: "Every microservice project needs Eureka"
**Wrong idea:** Add it, because the tutorial did.
**Correct idea:** Kubernetes and most cloud platforms already do this job. Check what you have first.

### Mistake 3: "Discovery and load balancing are the same"
**Wrong idea:** They are two words for one thing.
**Correct idea:** Discovery answers, "**Which** servers exist?" Load balancing answers, "Which **one** should I use now?" They work together.

## Interview tip

**Question:** "How does the order service find the payment service?"

**A strong answer:**

> Addresses change when servers restart or scale, so I would not write them in a settings file. On Kubernetes, I would use a Service. The order service calls a fixed name, and Kubernetes sends the request to a pod that is ready. Without Kubernetes, I could use a registry such as Eureka, where servers register and send heartbeats. In both cases, the list can be a little old after a crash, so I would add short timeouts and safe retries.

**Follow-up questions:**

- "What happens if the registry is down?" Callers continue with the last list they have. We also run several copies.
- "Client-side or server-side?" Server-side is easier with many languages. Client-side avoids an extra step.
- "How do you stop a server without errors?" It leaves the list first, finishes its current requests and then stops.

## Key takeaways

1. Server addresses change often. Never write them in settings files.
2. A **service registry** is a phone book of running services.
3. Servers **register**, send **heartbeats** and are removed when these stop.
4. **Client-side:** the caller picks from the list. **Server-side:** the platform picks.
5. Kubernetes Services do this for you, so you rarely need Eureka there.
6. The list is always a little late. Add timeouts and safe retries.
7. Run several copies of the registry.

## Quick check

### Why is `payment.url=http://10.0.1.15:8080` a bad idea?
The address changes when the server is replaced. New copies would also never be used.

### What is a heartbeat for?
It tells the registry that a server is still working. If heartbeats stop, the server is removed from the list.

### A server loses power. Why do some calls still fail?
The registry needs some time to notice. Until then, the dead server is still in the list.

### What is the difference between client-side and server-side discovery?
In client-side, the caller gets the list and chooses. In server-side, the caller uses one fixed name, and the platform chooses.

### Your app runs on Kubernetes. Do you need Eureka?
Usually not. A Kubernetes Service gives you a fixed name and finds the working pods.

## Next

**API Gateway.** Our services can now find each other. But how does a mobile app talk to 20 services? Next, you will learn how to give the outside world one single door.
