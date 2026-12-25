## What and why

In every lesson so far, the browser asks and the server answers. The server never speaks first.

Now think of a chat. Asha sends Ravi a message. It reaches our server, but Ravi's phone has not asked for anything. How does he find out?

The same question comes up for live scores, food delivery tracking and notifications.

> **In one minute:** There are four ways to get news from a server. The browser can ask again and again, or ask and wait. Or it can keep a connection open, either one-way (SSE) or two-way (WebSocket). Choose the simplest one that does the job.

Imagine that you are waiting for a parcel. You can check the door every five minutes. Or you can stay on the phone with the courier. We will use this picture for all four.

## Way 1: short polling

The browser asks every few seconds: "Anything new?"

**The parcel:** you walk to the door every five minutes.

Suppose 10,000 users ask every 3 seconds:

- `10,000 / 3 =` about **3,300 requests per second**
- Almost all of the answers are "no, nothing new".

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    B->>S: Anything new?
    S-->>B: No
    B->>S: Anything new?
    S-->>B: No
    B->>S: Anything new?
    S-->>B: Yes, one message
```

- **Good:** very easy. Works everywhere.
- **Bad:** a lot of wasted work, and news can be 3 seconds late.
- **Use it when:** updates are rare and a delay is fine, such as "is my report ready?"

## Way 2: long polling

The browser asks, and the server **does not answer yet**. It waits until there is news, or until about 30 seconds have passed. Then the browser asks again at once.

**The parcel:** you call the courier, and they stay on the line until the parcel arrives.

- **Good:** news arrives quickly, with far fewer empty answers.
- **Bad:** the server holds many open requests. After every message, the browser must ask again.
- **Use it when:** something newer is not possible, for example because of old network equipment.

## Way 3: Server-Sent Events (SSE)

The browser opens **one** connection, and the server keeps sending news through it. It goes in **one direction** only, from server to browser.

**The parcel:** the courier has a loudspeaker and announces every step. You can listen, but you cannot talk back.

- **Good:** normal HTTP. Browsers reconnect by themselves if the connection drops.
- **Bad:** one direction only, and only text.
- **Use it when:** the user mostly watches, such as live scores, order tracking or an AI answer that appears word by word.

To send something, the browser uses a normal `POST`. That is often enough.

## Way 4: WebSocket

The browser and the server open a connection that both can use at any time.

**The parcel:** a phone call. Both sides can speak whenever they want.

It starts as a normal HTTP request that asks to change to WebSocket. The server answers with code `101`, which means "switching". From then on, both sides send small messages.

- **Good:** fast in both directions.
- **Bad:** more work to build. You must handle reconnecting yourself, and scaling is harder.
- **Use it when:** both sides talk a lot, such as chat, games or editing a document together.

## All four side by side

| | Who starts? | Direction | Speed | Effort |
| :--- | :--- | :--- | :--- | :--- |
| Short polling | Browser, again and again | One answer per question | Slowest | Very low |
| Long polling | Browser, then waits | One answer per question | Fast | Medium |
| SSE | Browser, once | Server to browser | Fast | Low |
| WebSocket | Browser, once | Both ways | Fast | High |

```mermaid
flowchart TD
    A{"Is a delay of some seconds fine?"}
    A -->|"Yes"| B["Short polling"]
    A -->|"No"| C{"Does the browser also send a lot?"}
    C -->|"No"| D["SSE"]
    C -->|"Yes"| E["WebSocket"]
```

## The new problem: many servers

Suppose we choose WebSockets for our chat, and we have two servers:

- Asha is connected to server 1.
- Ravi is connected to server 2.

Asha sends a message, and it reaches server 1. But server 1 has no connection to Ravi. He gets nothing.

This is the stateless problem from the Load Balancers lesson again. An open connection lives in **one** server's memory. We cannot move it to Redis.

### The fix: let the servers talk to each other

```mermaid
sequenceDiagram
    participant A as Asha
    participant S1 as Server 1
    participant D as Database
    participant R as Redis
    participant S2 as Server 2
    participant B as Ravi
    A->>S1: Hi Ravi
    S1->>D: Save the message
    S1->>R: News for Ravi
    R->>S2: News for Ravi
    S2->>B: Hi Ravi
```

1. Server 1 saves the message in the database.
2. It publishes "news for Ravi" to Redis. This uses a feature called **Pub/Sub**: some programs publish, and others subscribe.
3. Server 2 is subscribed, because Ravi is connected to it. It gets the news.
4. Server 2 sends it to Ravi.

### Why save first?

Redis Pub/Sub does **not** store anything. If Ravi's phone is off, the news disappears.

So the database is the truth, and Pub/Sub is only a doorbell. When Ravi comes back online, his app asks: "What have I missed since message 812?"

## Three practical problems

### Dead connections

A phone goes into a tunnel. The connection is gone, but the server does not know. So both sides send a tiny "are you there?" message, for example every 30 seconds. This is called a **heartbeat**. If there is no answer, close the connection.

### Everybody reconnects at once

You restart a server with 30,000 open connections. All 30,000 phones reconnect in the same second, and the other servers may fall over.

The fix: each app waits for a **random** time, such as 1 to 10 seconds. If that fails, it waits longer the next time. The random part is called **jitter**.

### Every connection costs memory

A normal request is over in 50 ms. A WebSocket may stay open for hours. Suppose one connection costs 50 KB. Then 100,000 connections need about 5 GB. So plan your servers by the number of **open connections**, not only by requests per second.

## Spring Boot connection

SSE needs no extra library:

```java
@RestController
public class OrderTrackingController {

    private final Map<Long, List<SseEmitter>> watchers = new ConcurrentHashMap<>();

    @GetMapping(value = "/orders/{id}/live", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter watch(@PathVariable Long id) {
        // In a real app, first check that this order belongs to the user
        SseEmitter emitter = new SseEmitter(300_000L);   // 5 minutes
        List<SseEmitter> list =
                watchers.computeIfAbsent(id, key -> new CopyOnWriteArrayList<>());
        list.add(emitter);

        emitter.onCompletion(() -> list.remove(emitter));
        emitter.onTimeout(() -> list.remove(emitter));
        return emitter;
    }

    public void sendStatus(Long id, String status) {
        for (SseEmitter emitter : watchers.getOrDefault(id, List.of())) {
            try {
                emitter.send(status);
            } catch (IOException | IllegalStateException ex) {
                emitter.completeWithError(ex);   // This browser has gone
            }
        }
    }
}
```

- `SseEmitter` is one open connection to one browser.
- We keep a **list**, because a user may have the page open on a phone and a laptop.
- We remove connections that are finished. Otherwise memory fills up slowly.
- After 5 minutes, the connection ends, and the browser opens a new one by itself.

In the browser, it takes two lines:

```javascript
const live = new EventSource('/orders/99/live');
live.onmessage = (event) => showStatus(event.data);
```

For WebSockets, add `spring-boot-starter-websocket`:

```java
@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final ChatHandler chatHandler;

    public WebSocketConfig(ChatHandler chatHandler) {
        this.chatHandler = chatHandler;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(chatHandler, "/ws/chat")
                .setAllowedOrigins("https://myapp.com");
    }
}
```

- `ChatHandler` is your own class. It gets called when someone connects, sends a message or leaves.
- `setAllowedOrigins` lets only your own website connect. Do not use `*` in production.

## Real-world example

AI chat apps show an answer word by word. The public APIs of the large AI companies commonly send these words with **SSE**. The user sends one question, and then a lot of text flows in one direction. A WebSocket would work too, but it is not needed.

A food delivery app may mix several ways. This is an illustrative choice:

- **Order status:** SSE, because the user only watches.
- **Chat with the rider:** WebSocket, because both sides write.
- **"Is my invoice ready?":** short polling, because it is rare.
- **App closed:** a push notification through Apple or Google. An open connection cannot help when the app is not running.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Users see news at once | Open connections use memory |
| Fewer useless requests | Servers must pass messages to each other |
| Feels alive | Restarts and lost connections need care |

**Start simple.** If your users are happy with an update every 10 seconds, short polling is a perfectly good design.

## Confusion trap

### Mistake 1: "Real-time means WebSocket"
**Wrong idea:** Every live feature needs one.
**Correct idea:** If only the server sends news, SSE is easier and does the job.

### Mistake 2: "Redis Pub/Sub keeps my messages"
**Wrong idea:** An offline user will get them later.
**Correct idea:** It forgets them at once. Save every message in a database first.

### Mistake 3: "WebSockets scale like normal requests"
**Wrong idea:** Add servers behind the load balancer, and it works.
**Correct idea:** Each connection belongs to one server. The servers need a way to pass messages to each other.

## Interview tip

**Question:** "How does a chat message reach the other person immediately?"

**A strong answer:**

> Both users have an open WebSocket, perhaps to different servers. The sender's server first saves the message in the database. Then it publishes it through something like Redis Pub/Sub. The server that holds the other user's connection receives it and sends it to them. If that user is offline, we send a push notification, and the app loads the missed messages when it opens. I would also add heartbeats, and random waiting times for reconnecting.

**Follow-up questions:**

- "Why not SSE?" It goes in one direction only. Chat needs both, though SSE plus normal `POST` requests can also work.
- "How many connections can one server hold?" It depends on memory. Test it, and plan for open connections.
- "What happens when you restart a server?" Its users reconnect to others. Random waits spread out the load.

## Key takeaways

1. **Short polling** asks again and again. Easy, but wasteful.
2. **Long polling** asks and waits for news.
3. **SSE** keeps one connection open, from server to browser.
4. **WebSocket** keeps one open in both directions.
5. An open connection lives in one server, so servers must pass messages to each other.
6. Save the message first, then announce it. Pub/Sub does not store anything.
7. Use **heartbeats** to find dead connections, and **jitter** when reconnecting.
8. Choose the simplest way that does the job.

## Quick check

### 10,000 users poll every 5 seconds. How many requests per second is that?
`10,000 / 5 = 2,000` per second, and most of them find nothing new.

### A page shows a live cricket score. SSE or WebSocket?
SSE. The user only watches, so one direction is enough.

### Asha is on server 1 and Ravi is on server 2. How does her message reach him?
Server 1 saves and publishes it. Server 2 gets it, for example through Redis Pub/Sub, and sends it to Ravi.

### Ravi's phone was off. How does he get the message later?
It was saved in the database. When his app opens, it asks for everything after the last message it has.

### Why do apps wait for a random time before they reconnect?
So that thousands of phones do not come back in the same second and overload the servers.

## Next

**Monolith vs Microservices.** You have finished Stage 2. You know how data and messages move between many servers. In Stage 3, you will learn how to organise the code itself: one large app, or many small ones?
