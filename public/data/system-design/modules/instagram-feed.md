## What and why

You open Instagram and see the newest photos from the people you follow. It takes less than a second.

Now think about what must happen. You follow 300 people. The app has to find their newest posts, sort them and show the best 20. Millions of other people want the same, at the same time.

In the last lesson, a group message reached 1,000 people at most. A famous person here can have **50 million** followers.

> **In one minute:** Do not build the feed when somebody opens the app. Prepare it earlier: when someone posts, add the post to the lists of their followers. For very famous people, this would be too much work, so add their posts only when the feed is read.

Think of a newspaper. You could walk to the printer each morning and collect every page yourself. Instead, a finished newspaper is lying at your door. The work was done before you woke up.

## What must it do?

### Functional requirements

1. Post a photo with a text.
2. Follow and unfollow people.
3. See a feed with new posts from the people you follow.
4. Scroll down without end.
5. See the number of likes.

### Non-functional requirements

- **Fast:** the feed should open in under 200 ms.
- **Always available:** an old feed is better than an error.
- **A short delay is fine:** nobody minds if a photo appears 5 seconds later.

The last two points are very useful for us. In CAP words, we choose availability. In the words of the Consistency lesson, **eventual** is enough. There is one exception: you must see your **own** new post at once.

## Estimation

Assumptions:

- 10 million people are active per day. Each opens the feed 10 times.
- 2 million new posts per day.
- An average person has 200 followers.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Feed reads | 100 million / 100,000 seconds | **1,000 per second** |
| Busiest time | 1,000 × 5 | **5,000 per second** |
| New posts | 2 million / 100,000 | **20 per second** |
| Entries in feeds | 20 × 200 followers | **4,000 per second** |
| Photos | 2 million × 2 MB | **4 TB per day** |

**So we need:**

- There are 50 reads for each new post. Reading must be cheap.
- 4,000 small entries per second are easy for Redis.
- 4 TB of photos per day belong in object storage and a CDN.

## API design

**Post a photo.** First, the app uploads it with a pre-signed URL. Then:

```http
POST /api/v1/posts
Content-Type: application/json

{ "mediaKey": "photos/2026/06/7f3a.jpg", "caption": "Sunset in Goa" }
```

**Read the feed:**

```http
GET /api/v1/feed?limit=20
```

```json
{
  "posts": [
    {
      "id": 98210,
      "author": "asha",
      "imageUrl": "https://cdn.example/photos/7f3a.jpg",
      "caption": "Sunset in Goa",
      "likes": 341
    }
  ],
  "nextCursor": 98100
}
```

For more posts, the app sends `?cursor=98100`. This is the **cursor pagination** from the API Design lesson. With page numbers, new posts would push everything down while you scroll, and you would see some photos twice.

## Data model

**In MySQL**, which holds the truth:

```sql
CREATE TABLE posts (
    id         BIGINT PRIMARY KEY,
    author_id  BIGINT NOT NULL,
    media_key  VARCHAR(200) NOT NULL,
    caption    VARCHAR(2200),
    created_at TIMESTAMP NOT NULL,
    KEY idx_author (author_id, id)
);

CREATE TABLE follows (
    follower_id BIGINT NOT NULL,
    author_id   BIGINT NOT NULL,
    PRIMARY KEY (follower_id, author_id),
    KEY idx_author (author_id, follower_id)
);
```

`follows` needs both directions: "Whom do I follow?" and "Who follows me?" That is why it has two indexes.

The post IDs come from **Snowflake**. They grow with time, so sorting by ID also sorts by time.

**In Redis**, which holds prepared lists:

- `feed:42` → the IDs of the newest 500 posts for user 42
- `post:98210` → the details of one post

## Simple design

The easiest way is to ask the database when someone opens the feed:

```sql
SELECT p.*
FROM posts p
JOIN follows f ON f.author_id = p.author_id
WHERE f.follower_id = 42
ORDER BY p.id DESC
LIMIT 20;
```

```mermaid
flowchart TD
    U["User 42 opens the app"] --> A["Spring Boot"]
    A --> D[("MySQL: find, sort, take 20")]
```

This is correct, and for a small app it is completely fine.

## What breaks as traffic grows

1. **The query is heavy.** For each reader, MySQL must collect posts from 300 people and sort them. We would do that 5,000 times per second.
2. **It does not split well.** If posts are spread over many shards, one feed must ask all of them.
3. **We repeat the same work.** Most people open the app 10 times a day, and nearly the same list is calculated each time.

The idea that solves it: **do the work when someone posts, because that happens 50 times less often.**

## Final architecture

```mermaid
flowchart TD
    U["App"] --> A["Post and feed service"]
    U --> C["CDN: photos"]
    A --> D[("MySQL: posts, follows")]
    A --> K["Kafka: new post"]
    K --> W["Feed workers"]
    W --> R["Redis: prepared feeds"]
    A --> R
```

- **Posting:** save the post, send a message to Kafka and answer at once.
- **Feed workers:** add the post's ID to the lists of the followers.
- **Reading:** take the prepared list from Redis.
- **Photos** go directly from the CDN to the phone.

## Deep dive 1: push, pull or both?

This is the question that every interviewer asks.

### Push: prepare the feed when someone posts

Asha has 200 followers. She posts a photo, and a worker writes its ID into 200 lists.

```mermaid
sequenceDiagram
    participant A as Asha
    participant S as Post service
    participant W as Feed worker
    participant R as Redis
    participant B as Ravi
    A->>S: New photo
    S-->>A: Saved
    S->>W: Post 98210 from Asha
    loop For each of 200 followers
        W->>R: Add 98210 to their feed
    end
    B->>S: Show my feed
    S->>R: Read feed:ravi
    R-->>S: 98210, 98205, ...
    S-->>B: 20 posts
```

- **Good:** reading is extremely fast. It is only one list.
- **Bad:** famous people. One post would cause 50 million writes. At 100,000 writes per second, that takes **more than 8 minutes**, and all other posts wait behind it.

This way is also called **fan-out on write**. "Fan-out" means that one thing becomes many.

### Pull: build the feed when someone reads

When Ravi opens the app, we get the newest posts of everyone he follows, and sort them.

- **Good:** posting is cheap, no matter how many followers you have.
- **Bad:** reading is slow, because there is a lot to collect.

This is **fan-out on read**. It is also our simple design from above.

### Both together

- **Normal people** (up to about 50,000 followers): **push**.
- **Famous people:** **pull**. Their posts are in one small list for each star.

When Ravi opens his feed, we take his prepared list and add the newest posts of the few stars he follows:

```mermaid
flowchart TD
    A["Ravi opens the app"] --> B["His prepared list: normal friends"]
    A --> C["Lists of the 3 stars he follows"]
    B --> D["Put together, sort, take 20"]
    C --> D
    D --> E["Add photos, texts and likes"]
```

| | Push | Pull | Both |
| :--- | :--- | :--- | :--- |
| Reading | Very fast | Slow | Fast |
| Posting for normal people | 200 writes | 1 write | 200 writes |
| Posting for stars | 50 million writes | 1 write | 1 write |
| Complicated? | A little | No | More |

**Where is the border?** There is no magic number. 50,000 is only an example. You find the right one by measuring how long the workers need.

## Deep dive 2: small lists

### Save only the IDs

Should Ravi's list contain the whole post, with text and photo link? No, for two reasons:

1. **Memory.** An ID needs about 50 bytes in Redis with everything around it. A whole post may need 1,000.
2. **Changes.** If Asha corrects a spelling mistake, we would have to change 200 copies.

So the list holds only IDs. The details are stored once, under `post:98210`.

Let's calculate: `10 million users × 500 IDs × 50 bytes = 250 GB`. That fits into a Redis Cluster. With whole posts, it would be 5,000 GB.

### Fill in the details

1. Read 20 IDs from the list.
2. Ask Redis for all 20 posts in **one** request.
3. If some are missing, read them from MySQL and save them in Redis.

```mermaid
flowchart TD
    A["feed:42 gives 20 IDs"] --> B["Ask Redis for all 20 posts at once"]
    B --> C{"Are any missing?"}
    C -->|"Yes"| D["Read them from MySQL and save them in Redis"]
    C -->|"No"| E["Send the feed"]
    D --> E
```

Step 2 matters. If you ask 20 times, one after another, you have an N+1 problem in Redis.

### Not everyone needs a list

Many people have not opened the app for months. Why should we prepare feeds for them?

- Lists disappear after 30 days without a visit.
- Workers skip people who have no list.
- If someone returns after a year, we build their feed once with the slow query from the simple design. It takes a second, and after that it is fast again.

This saves a lot of memory and work.

## Likes

A famous photo gets 100,000 likes in one minute. If each one ran `UPDATE posts SET likes = likes + 1`, they would all wait for the same row.

So, as with clicks in the URL shortener:

1. Save each like as a row, with a unique rule on `(post_id, user_id)`. Nobody can like twice.
2. Count in Redis.
3. Write the total to MySQL every few seconds.

The number may be a few seconds old. It does not matter whether you see 100,341 or 100,352.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| A post is deleted | Remove the details. When reading, skip IDs without details |
| You unfollow someone | Check again when reading, or remove their posts in the background |
| Feed workers are slow | Posts appear later, but nothing is lost. Add more workers |
| Redis loses the lists | Build them again from MySQL when people come back. Limit how many at once |
| A worker handles a message twice | No harm. The same ID in the list twice counts once |
| Your own post is not there yet | Add your own newest posts when reading |

Why does the fifth one work? We use a **sorted set** in Redis, in which each entry can exist only once. Adding it again changes nothing. This is idempotent by nature.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: posts, follows, feed. Sorted by time |
| 5 to 10 min | Maths: 50 reads for each post |
| 10 to 20 min | API, tables and the simple SQL query |
| 20 to 35 min | Push, then stars, then both together |
| 35 to 45 min | Only IDs, inactive users, likes and failures |

**Name the problem with stars yourself**, before the interviewer does. It shows that you think ahead.

## Spring Boot connection

The worker that adds new posts to feeds:

```java
@Component
public class FeedWorker {

    private static final int STAR_LIMIT = 50_000;
    private static final int FEED_SIZE = 500;

    private final FollowRepository follows;
    private final StringRedisTemplate redis;

    public FeedWorker(FollowRepository follows, StringRedisTemplate redis) {
        this.follows = follows;
        this.redis = redis;
    }

    @KafkaListener(topics = "post-created", groupId = "feed-workers")
    public void onPost(PostCreated post) {
        if (post.followerCount() >= STAR_LIMIT) {
            add("star:" + post.authorId(), post.postId(), 100);
            return;
        }

        long lastSeen = 0;
        List<Long> followers;
        do {
            followers = follows.nextActiveFollowers(post.authorId(), lastSeen, 1_000);
            for (Long follower : followers) {
                add("feed:" + follower, post.postId(), FEED_SIZE);
                lastSeen = follower;
            }
        } while (followers.size() == 1_000);
    }

    private void add(String key, long postId, int maxSize) {
        redis.opsForZSet().add(key, String.valueOf(postId), postId);
        redis.opsForZSet().removeRange(key, 0, -maxSize - 1);
    }
}
```

- Stars get only one entry in their own list. Nothing is written to followers.
- We read followers in groups of 1,000, and not all at once.
- `removeRange` keeps only the newest entries.
- In a real system, send many Redis commands together, in a **pipeline**. This is much faster than one after another.

**A detail about numbers:** Redis sorts by a decimal number that is exact only up to about 9 × 10¹⁵. Snowflake IDs can be larger. Two posts from almost the same moment could then get the same place in the order. You can use the time in milliseconds as the sorting number instead.

Reading the feed:

```java
public FeedPage feed(long userId, Long cursor, int limit) {
    List<Long> ids = new ArrayList<>(feedStore.prepared(userId, cursor, limit));
    for (Long star : follows.starsFollowedBy(userId)) {
        ids.addAll(feedStore.star(star, cursor, limit));
    }

    List<Long> newest = ids.stream()
            .distinct()
            .sorted(Comparator.reverseOrder())
            .limit(limit)
            .toList();

    Long next = newest.isEmpty() ? null : newest.get(newest.size() - 1);
    return new FeedPage(postCache.findAll(newest), next);
}
```

Each list gives at most 20 posts that are older than the cursor. Together, we sort them and take the best 20. The last ID becomes the next cursor.

## Real-world example

**Twitter** has explained publicly how it handled this: prepared timelines in memory for most accounts, and a different way for accounts with very many followers. Many engineers know the problem from there.

Our design is an illustration, and not a description of Instagram's servers. Real apps today also do not sort only by time. A program decides which posts might interest you most. In our design, this would be one more step after putting the lists together.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Prepare feeds | Fast reading | Extra writes and memory |
| Two ways, for normal people and stars | No 50 million writes | More complicated code |
| Only IDs in lists | Little memory, easy changes | One more step when reading |
| No lists for inactive people | We save a lot | Their first visit is slower |
| Eventual consistency | Speed and availability | New posts appear some seconds later |

## Confusion trap

### Mistake 1: "Push is faster, so use it for everyone"
**Wrong idea:** Reading matters most, so always prepare.
**Correct idea:** One post by a star would cause 50 million writes and delay everybody else. Use pull for stars.

### Mistake 2: "Save the whole post in each feed"
**Wrong idea:** Then one step is enough when reading.
**Correct idea:** It needs about 20 times more memory, and each change must be made in every copy.

### Mistake 3: "Use page numbers"
**Wrong idea:** Page 2 is `OFFSET 20`.
**Correct idea:** New posts push the others down, and you see some twice. Use a cursor.

## Interview tip

**Question:** "How do you handle a user with 50 million followers?"

**A strong answer:**

> For normal users, I add the ID of a new post to a prepared list for each follower. For someone with 50 million followers, this would take many minutes and delay everyone else. So I treat accounts above a certain size differently. Their posts go only into one list of their own. When a follower opens the feed, I take the prepared list, add the newest posts of the few stars they follow, and sort. That costs only a few extra reads.

**Follow-up questions:**

- "What if somebody follows 1,000 stars?" That is rare. Keep the stars' lists in memory on each server, and limit how many you look at.
- "What if a user passes the border from normal to star?" New posts use the new way. Old entries stay and slowly disappear.
- "How would you sort by interest and not by time?" Take about 500 candidates from the lists, give each one a score and show the best.

## Key takeaways

1. A feed is read far more often than people post. So do the work **when posting**.
2. **Push** prepares lists for followers. Reading is then very fast.
3. **Pull** collects posts when reading. Posting is then very cheap.
4. Use push for normal people and pull for **stars**.
5. Store only **IDs** in the lists, and the details once.
6. Do not prepare feeds for people who never come.
7. Use a **cursor**, so that nothing appears twice while scrolling.
8. A delay of a few seconds is fine, but always show people their own posts.

## Quick check

### Why do we prepare feeds in advance?
People read about 50 times for each new post. It is cheaper to do the work once, when somebody posts.

### Someone with 50 million followers posts a photo. What does push cost?
50 million writes, which would take many minutes and block other posts.

### How does a star's post reach your feed?
It is in the star's own list. When you open the feed, it is added to your prepared list.

### Why do the lists contain only IDs?
It saves a lot of memory. If a post is changed or deleted, there is only one place to update.

### A person comes back after one year and has no list. What happens?
We build the feed once from the database. This takes a bit longer, and then it is fast again.

### Why a cursor and not page numbers?
New posts move the others down. With page numbers, you would see some posts twice.

## Next

**YouTube.** Photos of 2 MB were easy: object storage and a CDN. Next, you will work with videos of many gigabytes that must play smoothly, even on a train.
