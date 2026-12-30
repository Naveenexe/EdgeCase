## What and why

It is Friday evening, and a new season has been released. Millions of people press "Play" within the same hour.

Haven't we already solved this with YouTube? Partly. Small pieces, several qualities and a CDN are the same. But look at the differences:

| | YouTube | Netflix |
| :--- | :--- | :--- |
| Who uploads? | Everyone, at any time | A few studios, long before |
| How many videos? | Endless | Thousands |
| What will be popular? | A surprise | Mostly known in advance |
| Who may watch? | Everybody | Only people who pay |

The third line changes everything. If you know what people will watch tonight, you can **bring it to them before they ask**.

> **In one minute:** Videos are copied at night to servers near the viewers. Our own services never touch a video. They check who you are, show the home page and tell the player where to load from. If one of these services fails, the user sees something simpler, but can still watch.

Think of a bakery chain. It does not start to bake when you come in. The bread arrives at every shop before the morning rush.

## What must it do?

### Functional requirements

1. Show a home page with rows made for each user.
2. Play a film smoothly on a TV, a phone or a laptop.
3. Continue where you stopped, also on another device.
4. Let only paying users watch, and only what is allowed in their country.

Signing up, payments and the choice of recommendations are left out.

### Non-functional requirements

- **Playing is sacred.** Whatever else breaks, "Play" must work.
- **Starts fast:** within about 2 seconds.
- **The home page opens** in under 300 ms.
- **Whole data centres may fail**, and people should still be able to watch.

## Estimation

Assumptions:

- 5 million people watch at the same time in the evening.
- Each needs 5 megabits per second.
- The app saves the position every 60 seconds.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Video data | 5 million × 5 megabits | **25 terabits per second** |
| Saved positions | 5 million / 60 | About **83,000 per second** |
| All films and series | 10,000 hours × 50 GB | **500 TB** |

One hour of film needs so much space because it exists in many qualities and formats.

**So we need:**

- 25 terabits per second can come only from a CDN with many places.
- 500 TB is not much. A few large servers can hold most of it.
- 83,000 small writes per second need more than one normal MySQL primary.

Compare the first two lines. The amount of **data that is sent** is gigantic, but the **library** is small. That is why copying it close to the viewers works so well.

## API design

**The home page:** `GET /api/v1/home` returns rows such as "Continue watching" and "New".

**Press "Play":**

```http
POST /api/v1/titles/4711/play

HTTP/1.1 200 OK
{
  "startAtSeconds": 1312,
  "sources": [
    "https://mumbai-3.cdn.example/4711/master.m3u8?token=...",
    "https://pune-1.cdn.example/4711/master.m3u8?token=..."
  ]
}
```

There are **two** addresses. If the first one has a problem, the player switches to the second without asking us.

**Save the position:** `PUT /api/v1/titles/4711/position` with `{ "seconds": 1372 }`

## Data model

| Data | Where | Why |
| :--- | :--- | :--- |
| Users, subscriptions, titles | MySQL | Linked, few changes |
| Copy of titles and rights | Redis | Read all the time |
| Prepared home pages | Redis | One list for each user |
| Positions | Cassandra | Very many small writes |
| Videos | Object storage and CDN | Large files |

The table for positions, in Cassandra's language:

```sql
CREATE TABLE positions (
    profile_id  bigint,
    title_id    bigint,
    seconds     int,
    updated_at  timestamp,
    PRIMARY KEY (profile_id, title_id)
);
```

There is one row for each profile and title. A new position replaces the old one.

## Simple design

```mermaid
flowchart TD
    U["Viewer"] --> A["Spring Boot"]
    A --> D[("MySQL")]
    U --> C["CDN"]
    C --> S["Object storage"]
```

This is already a good design for a small service. The videos do not go through our app, as you learned with YouTube.

## What breaks as traffic grows

1. **The release.** At 6 PM, a million people want a new series. No CDN server has it yet, so all of them ask our storage.
2. **One slow helper blocks everything.** The recommendations need 10 seconds. So the home page needs 10 seconds too.
3. **83,000 positions per second** are too much for one database.
4. **A whole data centre fails** on a Friday evening.

## Final architecture

There are two worlds:

```mermaid
flowchart TD
    U["Player"] --> G["API gateway"]
    G --> H["Home page service"]
    G --> P["Play service"]
    G --> W["Position service"]
    P --> D[("MySQL and Redis")]
    W --> C[("Cassandra")]
    U ==>|"All videos"| E["CDN servers near you"]
    O["Object storage"] -.->|"Filled at night"| E
```

- The upper part **decides**: who are you, what may you watch, where is it? This is called the **control plane**.
- The lower part **delivers** the video. This is called the **data plane**.

In an airport, the tower decides which plane lands where. But it does not carry any passengers.

If the control plane is down for 5 minutes, people who are already watching notice almost nothing.

## Deep dive 1: bringing films close

### Long before the release

There are weeks of time to prepare the film. So we can try many settings and choose the best for each scene. A quiet drama needs less data than a car chase. YouTube cannot take so much time for every upload.

### At night

Between 2 and 5 in the morning, the networks are almost empty. That is when we copy to the CDN servers what people will probably watch tomorrow:

```mermaid
flowchart TD
    A["What was popular yesterday?"] --> C["List for tomorrow"]
    B["What is new tomorrow?"] --> C
    C --> D["Copy at night to servers in each city"]
    D --> E["Evening: everything is already there"]
```

This is **push CDN** from the CDN lesson. On YouTube, nobody knows which video will be popular tomorrow. So there, pull works better.

### When you press "Play"

1. **Are you allowed?** The service checks your subscription and your country.
2. **Which servers have this film?** And which of them are near you and not too busy?
3. The answer contains the best two addresses, with a **signed token** that is valid for a limited time.

```mermaid
sequenceDiagram
    participant P as Player
    participant S as Play service
    participant A as CDN in Mumbai
    participant B as CDN in Pune
    P->>S: Play title 4711
    Note over S: Subscription ok, country ok
    S-->>P: Mumbai first, then Pune
    P->>A: Piece 1
    A-->>P: Video
    P->>A: Piece 2
    A--xP: No answer
    P->>B: Piece 2
    B-->>P: Video
    Note over P: The viewer noticed nothing
```

The player repairs the problem **by itself**. This is quicker than anything we could do on the server.

## Deep dive 2: when something fails, show less

A home page is built from many services: continue watching, recommendations, top 10, new releases. Each may work 99.9% of the time. But with 20 of them:

`0.999²⁰ = 0.98`

So about 2 of 100 home pages would have a problem. That is too many.

**The solution:** no helper may break the page. For each row, we have a plan B and a plan C.

```mermaid
flowchart TD
    A["Fresh recommendations"] -->|"Slow or broken"| B["Yesterday's list from Redis"]
    B -->|"Not available"| C["Top 50 for everybody, in memory"]
    C --> D["The page always opens"]
    A -->|"Works"| D
    B -->|"Works"| D
```

- **Plan A:** the recommendations for this user, with a timeout of 200 ms.
- **Plan B:** the list that was calculated last night.
- **Plan C:** the 50 most popular titles. They are in the memory of each server, so they are always there.

With plan C, the user sees a page that is a little less personal. Most people will not notice.

This is called **graceful degradation**. Things get a little worse, but do not break. In a power cut, a hospital keeps the lights on in the operating room, and not in the car park.

### Protect "Play"

"Play" may depend on only a few things: subscription, rights and addresses. It must never call recommendations, statistics or the billing history.

What if even the check of the subscription fails? A business decision helps: **let people watch.** Most of them have paid. It is better that a few people watch for free for ten minutes than that five million see an error.

### How do you know that plan B works?

You do not, until you have tried it. So break something on purpose, during the day, when everyone is there to help. This is **chaos engineering**.

## Saving the position

83,000 writes per second sounds hard, but look closely:

- If one is lost, you are a minute further back. That is not a disaster.
- Only the newest one counts.

So we can make it easy:

1. The app saves every 60 seconds, and also when you press pause or stop.
2. The service writes to Cassandra, which can take many writes on many servers.
3. An older position never replaces a newer one. We compare the times.

Why the third point? Your phone was offline on a plane and sends its old position the next day. Meanwhile, you have continued on the TV. Without this check, you would jump back.

## When a whole region fails

Large services run in two or more parts of the world at the same time. If one has a problem, the traffic goes to the others.

For this, three things must be true:

- The services are **stateless**, so any region can answer any user.
- Important data is **copied** to all regions. A copy may be a second old.
- The other regions have enough **free room**. If two regions run at 80%, neither can take over the traffic of the other.

And again: practise it regularly. A plan that nobody has tried is only a hope.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Recommendations are down | Yesterday's list, then the top 50 |
| A CDN server fails | The player uses the second address |
| Positions cannot be saved | The player keeps them and sends them later |
| The subscription check fails | Allow watching for a limited time |
| A region is down | Send users to another region |
| A film was not copied to a city | Load it from a larger CDN location further away |

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Compare it with YouTube: few videos, known in advance |
| 5 to 10 min | Maths: 25 terabits per second, but only 500 TB |
| 10 to 20 min | Control plane and data plane |
| 20 to 35 min | Copying at night, then plan B and C |
| 35 to 45 min | Positions, and the failure of a region |

**A good first sentence:** "The videos are the easy part, because they never change and we know them in advance. So I will focus on staying available when something breaks."

## Spring Boot connection

One row of the home page, with plan B and C:

```java
@Service
public class RecommendationRow {

    private final RecommendationClient recommendations;
    private final SavedRows savedRows;       // yesterday's lists, in Redis
    private final PopularTitles popular;     // the top 50, in memory

    public RecommendationRow(RecommendationClient recommendations,
                             SavedRows savedRows, PopularTitles popular) {
        this.recommendations = recommendations;
        this.savedRows = savedRows;
        this.popular = popular;
    }

    @CircuitBreaker(name = "recommendations", fallbackMethod = "planB")
    public List<Long> titlesFor(long profileId) {
        return recommendations.load(profileId);     // timeout: 200 ms
    }

    private List<Long> planB(long profileId, Throwable error) {
        try {
            List<Long> saved = savedRows.find(profileId);
            if (!saved.isEmpty()) {
                return saved;
            }
        } catch (RuntimeException redisProblem) {
            // Redis has a problem too, so continue with plan C
        }
        return popular.top50();
    }
}
```

- The timeout of 200 ms is set in the client that calls the recommendations.
- After several errors, the **circuit breaker** stops asking. Then plan B comes at once, without waiting for the timeout.
- The call to Redis needs a short timeout too. Otherwise plan B would be the new problem.
- Plan C needs no network at all.
- In real code, also write the hidden error into the log and count it. Otherwise nobody sees that plan B has been running for days.

The rows should be loaded at the same time, and not one after another:

```java
public HomePage load(long profileId) {
    try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
        Future<List<Long>> resume = executor.submit(() -> continueRow.titlesFor(profileId));
        Future<List<Long>> forYou = executor.submit(() -> recommendationRow.titlesFor(profileId));
        Future<List<Long>> fresh = executor.submit(() -> newReleasesRow.titlesFor(profileId));
        return new HomePage(resume.get(), forYou.get(), fresh.get());
    } catch (InterruptedException | ExecutionException e) {
        throw new HomePageException(e);
    }
}
```

If each row needs 100 ms, all three together also need about 100 ms, and not 300. Virtual threads need Java 21 or newer.

## Real-world example

**Netflix** has written a lot about its systems in public:

- **Open Connect** is its own CDN. Netflix places special servers directly inside the networks of internet providers and fills them in quiet hours.
- **Chaos Monkey** is a tool that switches off servers on purpose, during working hours. So teams must build services that survive this.
- **Hystrix** was its library for circuit breakers. Today, Netflix no longer develops it actively, and many Spring teams use Resilience4j.

The rest of our design is an illustration, with our own numbers.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Copy films at night | Quick start, quiet networks | We sometimes copy films that nobody watches |
| Simpler pages when something fails | The page always opens | Sometimes less personal |
| Position every 60 seconds | Fewer writes | You may lose a minute |
| Let people watch when the check fails | No angry customers | A few watch for free |
| Several regions | We survive large failures | It costs much more, and is harder |

**For a small video service**, rent a normal CDN and use one region. Your own CDN makes sense only at a gigantic size.

## Confusion trap

### Mistake 1: "Netflix and YouTube are the same"
**Wrong idea:** Both show videos.
**Correct idea:** YouTube does not know what comes next, so it needs fast converting and a CDN that loads on demand. Netflix knows it in advance and can prepare.

### Mistake 2: "Every service must be up for the page to work"
**Wrong idea:** If one call fails, show an error.
**Correct idea:** Leave the row out or show a simpler one. Only a few things are really necessary.

### Mistake 3: "We have a plan B, so we are safe"
**Wrong idea:** It is in the code, so it works.
**Correct idea:** Untested plans often fail when you need them. Try them regularly.

## Interview tip

**Question:** "What happens if the recommendation service is down?"

**A strong answer:**

> The user should hardly notice. The call has a short timeout and a circuit breaker. If it fails, we show the list from last night, which is in Redis. If that is missing too, we show the most popular titles, which every server has in memory. "Play" does not depend on recommendations at all. We would test this regularly by switching the service off on purpose.

**Follow-up questions:**

- "How do you handle a big release?" Copy it to all CDN locations days before, and make it visible only at the right time.
- "How do you stop people from sharing accounts?" Count how many devices are playing. The player reports regularly that it is still active.
- "How do you protect the films?" Encrypt them, and give the key only to allowed devices. This is called **DRM**.

## Key takeaways

1. Netflix has **few titles**, and it knows early what will be popular.
2. The **control plane** decides, and the **data plane** delivers.
3. Copy films to servers near the viewers **at night**.
4. Give the player **two addresses**, so that it can repair problems itself.
5. Every row needs a **plan B and a plan C**.
6. "Play" may depend only on what is really necessary.
7. Old positions must never replace newer ones.
8. Test failures **on purpose**, before they happen by themselves.

## Quick check

### Why can Netflix copy films to the CDN before anyone asks?
It has a small library and knows quite well what people will watch.

### What is the difference between the control plane and the data plane?
The control plane decides who may watch and from where. The data plane sends the video.

### A CDN server fails in the middle of a film. Who solves the problem?
The player. It got a second address at the start and loads the next piece from there.

### The recommendations need 10 seconds. What does the user see?
After 200 ms, we stop waiting and show yesterday's list or the most popular titles.

### Why is it fine to lose one saved position?
The next one comes a minute later. In the worst case, you watch one minute again.

### Your phone was offline and sends an old position. What must not happen?
It must not replace the newer one from your TV. So we compare the times.

## Next

**Amazon.** A film can be watched by a million people at once. The last pair of shoes can be sold only once. Next, you will design a shop that never sells more than it has.
