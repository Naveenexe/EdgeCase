## What and why

In the last lesson, we used Redis to answer most reads without touching MySQL. Our data is fast now. But a user in Mumbai still says the site feels slow.

Our server is in Virginia, USA. A message needs about 200 ms to go there and come back. No amount of caching on the server can fix that, because the problem is **distance**.

Now think of a page with 30 images. All of them make this long trip, and all of them use up our server's network.

> **In one minute:** A CDN is a group of servers around the world that keep copies of your files. Each user downloads from the nearest one. It is faster for users and less work for your server.

Think of a popular book. If there were only one shop in the whole world, everyone would wait for shipping. Instead, copies are kept in shops in every city. A CDN does this for your files.

**Our system so far:** a load balancer, several Spring Boot servers, Redis and MySQL. **The unsolved problem:** users who are far away.

## How a CDN works

Two words you need:

| Word | Meaning |
| :--- | :--- |
| **Origin** | Your own server or storage, which has the real file |
| **Edge server** | A CDN server close to users, which keeps a copy |

**CDN** stands for Content Delivery Network. Here is what happens when someone in Mumbai opens a page with `banner.jpg`:

1. The browser asks DNS for `cdn.myapp.com`.
2. The CDN sends the user to a nearby edge server, in this case in Mumbai.
3. **First visitor:** Mumbai does not have the file. It fetches it from the origin, keeps a copy and sends it on.
4. **Everyone after that:** Mumbai sends its copy straight away.

```mermaid
sequenceDiagram
    participant A as First user
    participant E as Mumbai edge
    participant O as Origin in Virginia
    participant B as Next user
    A->>E: Get banner.jpg
    E->>O: I do not have it, please send it
    O-->>E: Here it is
    Note over E: Keep a copy
    E-->>A: banner.jpg (slow, once)
    B->>E: Get banner.jpg
    E-->>B: banner.jpg (fast)
```

### What do we gain?

These are example numbers:

| | Without a CDN | With a CDN |
| :--- | :--- | :--- |
| Round trip for a user in Mumbai | About 200 ms | About 15 ms |
| Times our server sends the file to 50,000 users | 50,000 | About 1 per city |

The users are happy because it is fast. We are happy because our server has much less to do.

## Pull and push

How does the file get to the edge servers? There are two ways.

### Pull CDN

The edge fetches a file the first time someone asks for it. The example above was a pull CDN.

- **Good:** nothing extra to do. Files nobody wants are never copied.
- **Bad:** the first visitor in each city waits longer.

### Push CDN

You upload the files to the CDN before anyone asks.

- **Good:** even the first visitor gets it fast.
- **Bad:** more work for you, and you may store files that nobody opens.

```mermaid
flowchart TD
    Q{"Do you know many people will want this file at a set time?"}
    Q -->|"No"| P["Pull: copy it when someone asks"]
    Q -->|"Yes, such as a big film release"| U["Push: copy it everywhere first"]
```

**Which one?** Pull is the normal choice for websites. Push helps with big launches, such as a game update that millions will download on the same evening.

## How long should a copy be kept?

Your server decides this with a header called `Cache-Control`:

```http
Cache-Control: public, max-age=31536000, immutable
```

| Part | Meaning |
| :--- | :--- |
| `public` | Shared caches, such as a CDN, may keep it |
| `max-age=31536000` | Keep it for this many seconds, here one year |
| `immutable` | This file will never change |
| `no-store` | Do not keep a copy anywhere |

### The problem: you change a file, but users see the old one

You upload a new `logo.png`. Edge servers and browsers still have the old copy, and may keep it for a year.

**The best fix is to change the file's name.** Build tools do this for you by adding a code made from the file's contents:

- Old file: `app.3f9a.js`
- New file: `app.8c21.js`

A new name means nobody has an old copy of it. The page itself, `index.html`, points to the new names, so it should be kept only for a very short time. This trick is called **cache busting**.

```mermaid
flowchart TD
    H["index.html (always checked)"] --> A["app.8c21.js (kept for a year)"]
    H --> B["style.77ab.css (kept for a year)"]
    N["You release a new version"] --> H2["index.html points to new names"]
```

**The other fix** is to tell the CDN to delete its copies. This is called a **purge**. It takes some time, and it does not clear the copies already saved in people's browsers.

## Two more benefits

- **Protection:** in a **DDoS attack**, many machines flood your site with fake requests. A CDN is huge, so it can absorb much of that before it reaches you.
- **Faster secure connections:** in the first lesson, you saw that TCP and TLS need round trips. With a CDN, those short trips happen with a server nearby.

The second benefit can help your API too, even when its replies are not cached.

## Never cache private data

This is the most dangerous mistake with a CDN.

Suppose `GET /orders` returns the orders of the logged-in user. If you mark it `public`:

1. Asha opens her orders. The CDN keeps a copy.
2. Ravi opens `/orders`. The CDN sends him the copy.
3. Ravi sees **Asha's** orders, with her address and phone number.

So public files, such as images and scripts, can be cached. Private pages, such as orders, profiles and payments, must use `no-store`.

## Spring Boot connection

Your controller can decide this for each endpoint:

```java
@RestController
@RequestMapping("/api/v1")
public class CatalogController {

    private final BannerService bannerService;
    private final OrderService orderService;

    public CatalogController(BannerService bannerService, OrderService orderService) {
        this.bannerService = bannerService;
        this.orderService = orderService;
    }

    // The same for everyone, so a CDN may keep it for 5 minutes
    @GetMapping("/banners")
    public ResponseEntity<List<BannerDto>> banners() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.maxAge(5, TimeUnit.MINUTES).cachePublic())
                .body(bannerService.findActive());
    }

    // Private, so nobody may keep a copy
    @GetMapping("/orders")
    public ResponseEntity<List<OrderDto>> myOrders() {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(orderService.findForCurrentUser());
    }
}
```

- `cachePublic()` allows shared copies.
- `noStore()` forbids any copy.

Spring Security helps here. By default, it adds headers that tell caches not to store a response, unless you set your own.

If Spring Boot serves your CSS and JavaScript, these settings add the headers and put a content code in the file names:

```properties
spring.web.resources.cache.cachecontrol.max-age=365d
spring.web.resources.chain.strategy.content.enabled=true
spring.web.resources.chain.strategy.content.paths=/**
```

The new names are used only where your page creates its links through Spring, for example with Thymeleaf. A React build does the same job with its own tools.

## Real-world example

**Netflix** has published details of its own CDN, called **Open Connect**. It places its own servers inside or close to internet providers. When you press play, the video usually comes from a server near you, not from another continent.

Smaller companies do not build this. They pay for one, such as Cloudflare, Amazon CloudFront, Akamai or Fastly.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Fast for users everywhere | You pay for the traffic it sends |
| Much less work for your servers | Old copies can stay around |
| Helps against attacks | A wrong setting can leak private data |

**When to use it:** your site has images, videos, scripts or downloads, and users in many places.

**When not to:** an internal tool used in one office, or replies that are different for every user.

### CDN or Redis?

They are both caches, but they do different jobs:

| | CDN | Redis |
| :--- | :--- | :--- |
| Where it is | Close to users | Close to your servers |
| What it keeps | Files and public pages | Data from the database |
| Who talks to it | Browsers | Your Spring Boot app |

Most large sites use both.

## Confusion trap

### Mistake 1: "Put every API behind the CDN with `public`"
**Wrong idea:** Caching everything makes the whole app faster.
**Correct idea:** Private replies would be shown to other people. Cache only what is the same for everyone.

### Mistake 2: "A CDN and Redis are the same thing"
**Wrong idea:** We have Redis, so we do not need a CDN.
**Correct idea:** Redis saves work for the database. A CDN saves distance for the user.

### Mistake 3: "I replaced the file, so everyone sees the new one"
**Wrong idea:** Uploading a new `logo.png` updates it everywhere.
**Correct idea:** Old copies stay until they expire. Use a new file name.

## Interview tip

**Question:** "Users in other countries say your site is slow. What would you do?"

**A strong answer:**

> I would measure first, to check that distance is the problem. If it is, I would put images, scripts and videos on a CDN, so each user downloads from a nearby server. I would give files names based on their contents and keep them for a long time. Private API replies would be marked no-store, so they are never shared. This also takes most of the file traffic away from our servers.

**Follow-up questions:**

- "How do you update a file on a CDN?" Publish it under a new name. Purge only when you must keep the same name.
- "Pull or push?" Pull for normal sites, push for big planned releases.
- "What if the API itself is far away?" Run servers and database copies in more regions. The next lessons lead there.

## Key takeaways

1. Distance costs time. A trip across the world can take 200 ms.
2. A **CDN** keeps copies of files on **edge servers** close to users.
3. The **origin** has the real file. The edge asks for it only when it has no copy.
4. **Pull** copies a file when someone asks. **Push** copies it in advance.
5. `Cache-Control` decides who may keep a copy, and for how long.
6. Change the file name when the contents change, so nobody gets an old copy.
7. Never let a CDN cache private data.
8. A CDN and Redis solve different problems and work well together.

## Quick check

### What is the difference between an origin and an edge server?
The origin has the real file. An edge server is close to users and keeps a copy.

### Why does the first visitor in a city wait longer with a pull CDN?
The edge has no copy yet, so it must fetch the file from the origin. Later visitors get the copy.

### You changed `app.js`, but users still get the old one. What is the best fix?
Give the new file a new name, such as `app.8c21.js`. Nobody has an old copy under that name.

### Why must `/orders` use `no-store`?
The reply is private. If the CDN kept a copy, it could show one person's orders to another.

### We already use Redis. Why add a CDN?
Redis is next to our servers, so it does not make the trip shorter. A CDN brings files close to the user.

## Next

**SQL vs NoSQL.** So far, all our data lives in MySQL. Next, you will learn when another kind of database is a better choice, and when MySQL is still the right one.
