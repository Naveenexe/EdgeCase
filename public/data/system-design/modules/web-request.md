## What and why

You type `https://myapp.com/users/1` and press Enter. A moment later, the user's details appear.

Most beginners picture three steps: browser, Spring Boot, MySQL. In reality, several other things happen before your controller even runs.

Why should you care? Because many real problems happen outside your Java code. If a website's address lookup fails, your code never runs at all. To fix a problem, you first need to know which step it is in.

> **In one minute:** The browser finds the server's address, opens a secure connection, and sends a request. Your Spring Boot app handles it, asks MySQL for data, and sends back JSON.

This is the first lesson, so our system is as small as it gets: **one Spring Boot server and one MySQL database**. Every later lesson improves one part of this path.

## The whole journey

Think of ordering food by phone. You find the restaurant's number, call it, wait for someone to answer, and place your order. The kitchen cooks it, and the food comes back to you.

A web request works in the same order:

| Step | Phone order | Web request |
| :--- | :--- | :--- |
| 1 | Find the phone number | DNS finds the server's address |
| 2 | Call, and someone answers | TCP opens a connection |
| 3 | Make sure it is the real restaurant | TLS checks the server and encrypts the data |
| 4 | Place the order | The browser sends an HTTP request |
| 5 | The kitchen cooks | Spring Boot and MySQL do the work |
| 6 | Food arrives | The browser receives JSON |

```mermaid
flowchart TD
    B["Browser"] -->|"1. What is the address?"| D["DNS"]
    D -->|"2. 15.197.225.128"| B
    B -->|"3. Connect and send request"| S["Spring Boot"]
    S -->|"4. Ask for user 1"| M[("MySQL")]
    M -->|"5. Return the row"| S
    S -->|"6. Send JSON"| B
```

The browser talks to DNS first, and only then to your server. MySQL never talks to the browser directly.

Now let's go through each step slowly.

## Step 1: Find the server (DNS)

The browser first splits the URL into parts:

| Part | Value | Meaning |
| :--- | :--- | :--- |
| Scheme | `https` | Use a secure connection |
| Domain | `myapp.com` | Which website |
| Path | `/users/1` | What we want from it |

**The problem:** computers find each other using numbers, not names. Each server has an **IP address**, such as `15.197.225.128`.

**The solution:** **DNS** (Domain Name System) turns a name into an IP address. It works like the contacts list on your phone: you tap "Rahul", and the phone finds his number.

### Does this happen on every click?

No, that would be slow. The answer is saved for a while. Saving an answer so you can reuse it is called **caching**. How long it may be reused is called its **TTL** (Time To Live), for example 300 seconds.

The browser looks in this order and stops as soon as it finds the answer:

1. The browser's own cache.
2. The computer's cache.
3. A DNS server, usually run by your internet provider. It often has the answer saved from other users.
4. If nobody has it, that DNS server asks the official DNS servers for `myapp.com`.

**What breaks if DNS fails?** The browser cannot find your server. Your app may be perfectly healthy, but nobody can reach it by name.

## Step 2: Open a secure connection (TCP and TLS)

Now the browser knows the address. Before it can ask for anything, two things must happen.

### TCP: make sure both sides can hear each other

Data travels over the internet in small pieces called **packets**. Packets can get lost or arrive in the wrong order. **TCP** fixes this. It puts them back in order and resends any that go missing.

TCP starts with a short greeting called the **three-way handshake**:

1. Browser: "Can you hear me?" (`SYN`)
2. Server: "Yes. Can you hear me?" (`SYN-ACK`)
3. Browser: "Yes, let's start." (`ACK`)

### TLS: keep the conversation private

The `s` in `https` means the connection uses **TLS**. It does two jobs:

- **It proves who the server is.** The server shows a certificate, which works like an ID card for `myapp.com`.
- **It encrypts the data.** People on the same Wi-Fi cannot read your password.

### What does this cost?

A **round trip** is the time for a message to reach the server and for the reply to come back. Assume one round trip takes 30 ms:

- TCP handshake: 1 round trip = 30 ms
- TLS handshake (version 1.3): 1 round trip = 30 ms
- Total before the first request: **60 ms**

Paying 60 ms for every request would be a waste. So the browser keeps the connection open and uses it again. This is called **Keep-Alive**.

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    B->>S: SYN
    S-->>B: SYN-ACK
    B->>S: ACK
    Note over B,S: TCP is ready (30 ms)
    B->>S: TLS hello
    S-->>B: Certificate and keys
    Note over B,S: Connection is private (30 ms more)
    B->>S: GET /users/1
    S-->>B: 200 OK
    B->>S: GET /users/2 (same connection)
    S-->>B: 200 OK
```

Look at the last two lines. The second request goes straight through, with no new handshakes.

## Step 3: Inside your Spring Boot app

The request that reaches your server is plain text:

```http
GET /users/1 HTTP/1.1
Host: myapp.com
Accept: application/json
```

Each part of Spring Boot does one job and passes the request on:

1. **Tomcat** receives the request. It is the web server inside your Spring Boot app. It gives each request to a **thread**, which is like a worker. By default there are up to 200.
2. **Filters** run next. Spring Security, for example, checks whether the user is logged in.
3. **DispatcherServlet** reads the path and picks the right controller method. It is like a receptionist.
4. **Controller** takes the `1` from the URL and calls the service.
5. **Service** applies your business rules, such as "is this person allowed to see this user?"
6. **Repository** asks for the data. Hibernate turns the Java call into SQL.
7. **HikariCP** lends a database connection. It keeps a small set of open connections, 10 by default.
8. **MySQL** finds the row and returns it.
9. **Jackson** turns the Java object into JSON.

```mermaid
flowchart TD
    T["Tomcat receives the request"] --> F["Filters check login"]
    F --> DS["DispatcherServlet picks the method"]
    DS --> C["Controller"]
    C --> S["Service"]
    S --> R["Repository and Hibernate"]
    R --> H["HikariCP lends a connection"]
    H --> DB[("MySQL")]
```

The answer then travels back up the same path. Jackson converts it on the way out:

```json
{
  "id": 1,
  "name": "John"
}
```

### What breaks when too many requests arrive?

Suppose 500 slow requests arrive together:

- Tomcat has 200 workers, so 200 requests start and 300 wait.
- Only 10 database connections exist, so just 10 of those 200 can use MySQL at once.
- The other 190 workers stand and wait.

If the wait is too long, users see a timeout. Notice that the narrowest point is the database, not Tomcat.

## Where does the time go?

Here is an example for a first visit. These numbers are assumptions, but the pattern is common:

| Step | Time |
| :--- | :--- |
| DNS lookup | 20 ms |
| TCP and TLS | 60 ms |
| Request and reply on the network | 30 ms |
| Spring Boot code | 10 ms |
| MySQL query | 100 ms |
| **Total** | **220 ms** |

Your Java code took only 10 ms. Most of the time went to the network and the database. On the second request, the DNS, TCP and TLS steps are skipped, so it takes about 140 ms.

## Spring Boot connection

This is the controller that handles our request:

```java
@RestController
@RequestMapping("/users")
public class UserController {

    private final UserService userService;

    public UserController(UserService userService) {
        this.userService = userService;
    }

    @GetMapping("/{id}")
    public UserDto getUser(@PathVariable Long id) {
        return userService.findUser(id);
    }
}
```

What each part does:

- `@RestController` says "turn whatever I return into JSON".
- `@RequestMapping("/users")` and `@GetMapping("/{id}")` together match `GET /users/1`.
- `@PathVariable Long id` takes `1` from the URL.
- `UserDto` is a small object with only the fields we want to show. Returning the full database entity could leak private fields.

These settings control the limits we just talked about. The values shown are the defaults:

```properties
server.port=8080
server.tomcat.threads.max=200
spring.datasource.hikari.maximum-pool-size=10
```

## Real-world example

Think about opening a profile page on a social media app. This is an illustrative flow, not the design of any one company.

1. The app connects once (DNS, TCP, TLS).
2. It asks for the profile: name, bio and follower count.
3. It asks for the latest 12 posts, using the same connection.
4. It loads the photos from a **CDN**, which is a group of servers that keep copies of files close to users.

One tap causes many requests. The photos skip Spring Boot, so its workers stay free for real work. You will learn about CDNs in a later lesson.

## Trade-offs

Our system has one server and one database.

| Good | Bad |
| :--- | :--- |
| Quick to build | If the server stops, the whole site is down |
| Easy to debug | One server can handle only so many users |
| Cheap to run | The database gets crowded as traffic grows |

**When is this enough?** For a college project, an internal tool or a new product with few users. Start here, and add more parts only when you have a real reason.

**What is the alternative?** Several servers, a cache and copies of the database. That handles more users, but it is harder to build and run.

## Confusion trap

### Mistake 1: "A request is just controller to database"
**Wrong idea:** If something is slow, the problem must be in my Java code or my SQL.
**Correct idea:** It can also be DNS, an expired certificate, a slow network, or requests waiting for a free worker.

### Mistake 2: "Every request repeats DNS, TCP and TLS"
**Wrong idea:** Every API call pays the full connection cost.
**Correct idea:** DNS answers are cached and connections are reused. Usually only the first request pays.

### Mistake 3: "More Tomcat threads will make it faster"
**Wrong idea:** Changing 200 threads to 2,000 makes a slow page 10 times faster.
**Correct idea:** If only 10 database connections exist, the extra threads just join the queue.

## Interview tip

**Question:** "What happens when you type a URL and press Enter?"

**A strong answer:**

> First, the browser finds the server's IP address using DNS, often from a cache. Then it opens a TCP connection and does a TLS handshake for security. It sends an HTTP request. On the server, Tomcat gives the request to a thread, and DispatcherServlet calls the right controller. The service gets the data from the database, and Jackson turns it into JSON. The response comes back on the same connection, which stays open for the next request.

Say the steps in order. The interviewer is checking that you know the whole path, not just the Java part.

**Follow-up questions:**

- "What if 10,000 users do this at the same time?" Talk about waiting threads and database connections, then suggest more servers and a cache.
- "How would you find the slow step?" Measure each step instead of guessing. That is the next lesson.

## Key takeaways

1. **DNS** turns a name like `myapp.com` into an IP address.
2. **TCP** makes delivery reliable. **TLS** makes it private and proves who the server is.
3. DNS answers are cached and connections are reused, so later requests are faster.
4. Inside Spring Boot, the order is Tomcat, filters, DispatcherServlet, controller, service, repository.
5. **HikariCP** lends database connections, and **Jackson** creates the JSON.
6. The network and the database usually take more time than your Java code.
7. The narrowest point limits the whole system. Here, it is the 10 database connections.

## Quick check

### Why do we need DNS?
Computers find each other by IP address, not by name. DNS turns `myapp.com` into an address such as `15.197.225.128`.

### What is the difference between TCP and TLS?
TCP makes sure data arrives completely and in order. TLS encrypts that data and proves the server is the real one.

### Why is the second request usually faster than the first?
The DNS answer is already cached and the connection is already open. The browser skips the lookup and both handshakes.

### What does DispatcherServlet do?
It looks at the path and method of the request, and calls the matching controller method.

### 200 requests are running but there are only 10 database connections. What happens?
Ten requests can use the database at once. The others wait for a free connection, and some may time out.

### Where does the JSON come from?
The controller returns a Java object, and Jackson converts it to JSON.

## Next

**Latency and Bottlenecks.** You now know every step of a request. Next, you will learn how to measure those steps and find the one that is slowing everything down.
