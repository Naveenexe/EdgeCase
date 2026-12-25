## What and why

Your program crashes with 300 lines of error text. You want to show it to a friend. A chat message that long is painful to read. So you paste the text on a website and send your friend a short link. This is what **Pastebin** does.

It sounds like the URL shortener that we built. There is a short code, and behind it is something longer. But there is one important difference:

- A long link has about 100 **bytes**.
- A text can have up to 10 **megabytes**. That is 100,000 times more.

This one difference changes the whole design.

> **In one minute:** Keep the facts about each text in MySQL, and the text itself in object storage. Popular small texts are also kept in Redis. When a text expires, stop showing it at once, and delete it later in the background.

Think of a library. The catalogue has a small card for each book: title, author and shelf number. The books themselves stand on the shelves. Nobody glues the whole book onto the card.

## What must it do?

### Functional requirements

1. Save a text and get a short link.
2. Open the link and see the text.
3. Choose when it expires, for example after one day.
4. Choose who can see it: everyone, only people with the link, or only me.
5. Delete my own text.

### Non-functional requirements

- **Safe:** a saved text must not disappear before its time.
- **Fast:** popular texts should open in less than about 100 ms.
- **Limited:** at most 10 MB for each text. Otherwise someone will use us as a free hard disk.
- **Private means private:** nobody else may see a private text.

## Estimation

Assumptions:

- 1 million new texts per day.
- Each is read 10 times on average.
- The average size is 10 KB. Most are small, and a few are very large.

| What | Calculation | Result |
| :--- | :--- | :--- |
| New texts | 1 million / 100,000 seconds | **10 per second** |
| Reads | 10 × 10 | **100 per second** |
| Busiest time | 100 × 5 | **500 reads per second** |
| Text per day | 1 million × 10 KB | **10 GB** |
| Text in 5 years | 10 GB × 365 × 5 | About **18 TB** |
| Facts in 5 years | 1.8 billion × 200 bytes | About **365 GB** |

**So we need:**

- The number of requests is small. That is not our problem.
- 18 TB of text is our problem. It should not be in MySQL.
- 365 GB of facts still fit on one machine. Many texts expire, so the real number is lower.

Compare this with the URL shortener. There, the number of **reads** shaped the design. Here, it is the **size**.

## API design

**Save a text:**

```http
POST /api/v1/pastes
Content-Type: application/json

{
  "content": "Exception in thread main ...",
  "visibility": "UNLISTED",
  "expiresIn": "P1D"
}
```

```http
HTTP/1.1 201 Created

{
  "code": "k7Pq2Zx",
  "url": "https://paste.example/k7Pq2Zx",
  "expiresAt": "2026-06-02T10:00:00Z"
}
```

- `UNLISTED` means that everyone with the link can read it, but it does not appear in any list.
- `P1D` is a standard way to write "one day". Java understands it.

**Read:** `GET /api/v1/pastes/k7Pq2Zx`

**Delete:** `DELETE /api/v1/pastes/k7Pq2Zx`. It answers 204, and only the owner may do it.

If a text is too large, we answer `413 Content Too Large`. If it has expired, we answer 404.

## Data model

MySQL has only the facts:

```sql
CREATE TABLE pastes (
    id          BIGINT PRIMARY KEY,
    code        VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_id    BIGINT NULL,
    visibility  VARCHAR(10) NOT NULL,
    object_key  VARCHAR(200) NOT NULL,
    size_bytes  INT NOT NULL,
    created_at  TIMESTAMP NOT NULL,
    expires_at  TIMESTAMP NULL,
    UNIQUE KEY uk_code (code),
    KEY idx_expires (expires_at)
);
```

- `object_key` says where the text is in object storage, such as `2026/06/01/k7Pq2Zx.gz`.
- `idx_expires` helps us later to find expired texts quickly.

We compress the text before saving it. Text often becomes three to five times smaller, which saves money.

## Simple design

For a small project, one table with a `TEXT` column is enough:

```mermaid
flowchart TD
    U["User"] --> A["Spring Boot"]
    A --> D[("MySQL: facts and text")]
```

With 1,000 texts per day, this is a good design. Say this in an interview, and then explain when it stops being good.

## What breaks as traffic grows

1. **The database becomes huge.** With 18 TB, a backup takes many hours, and so does restoring it.
2. **Useful data is pushed out of memory.** MySQL keeps popular data in memory. A few texts of 10 MB can push out thousands of small rows.
3. **Large texts block threads.** A slow phone needs a long time to download 10 MB, and one of our threads is busy all that time.
4. **Expired texts stay.** If nobody deletes them, we pay for them forever.

## Final architecture

```mermaid
flowchart TD
    U["User"] --> LB["Load balancer"]
    LB --> A["Spring Boot: several copies"]
    A --> R["Redis: small popular texts"]
    A --> D[("MySQL: facts")]
    A --> S["Object storage: texts"]
    J["Cleaning job"] --> D
    J --> S
```

- **MySQL** answers, "Does it exist? Who may see it? Where is it?"
- **Object storage** keeps the texts themselves.
- **Redis** keeps small texts that are read often.
- A **cleaning job** deletes expired texts.

The short codes are made the same way as in the URL shortener. For texts that are "unlisted", a **random** code is better, because the code is the only thing that protects them.

## Deep dive 1: saving and reading

### Which one do you save first?

A new text needs two steps: save the text in object storage, and save the facts in MySQL. One transaction cannot cover both. A crash can happen between them.

| Order | After a crash in the middle |
| :--- | :--- |
| Facts first, then text | The link exists, but the text is missing. The user sees an error |
| Text first, then facts | A file exists that nobody knows. The user gets an error and tries again |

The second one is better. A forgotten file costs a tiny bit of money. A broken link breaks our promise.

```mermaid
sequenceDiagram
    participant U as User
    participant A as Spring Boot
    participant S as Object storage
    participant D as MySQL
    U->>A: Save this text
    Note over A: Check the size, make a code
    A->>S: 1. Save the text
    S-->>A: Saved
    A->>D: 2. Save the facts
    D-->>A: Saved
    A-->>U: 201 and the link
```

**The rule:** save the big thing first, then the row that points to it. The text becomes visible only at the last step.

### Reading a text

1. Look up the facts, in Redis or MySQL.
2. Has it expired? Answer 404.
3. Is it private? Check that the user is the owner.
4. Get the text from Redis or from object storage.

```mermaid
flowchart TD
    A["Open k7Pq2Zx"] --> B{"Does it exist, and has it not expired?"}
    B -->|"No"| X["404"]
    B -->|"Yes"| C{"Is it private?"}
    C -->|"Yes, and not the owner"| X
    C -->|"No, or it is the owner"| D{"Is it small?"}
    D -->|"Yes"| E["Send it from Redis or storage"]
    D -->|"No"| F["Give a short download link"]
```

### Small and large texts are treated differently

- **Small texts**, up to about 64 KB, are most of them. We can keep them in Redis when they are popular.
- **Large texts** never go into Redis. One text of 10 MB uses the same memory as 1,000 texts of 10 KB.

For large ones, our server creates a **pre-signed URL**, as you learned in the Object Storage lesson. The browser then downloads the text directly from the storage, and our threads stay free.

## Deep dive 2: making texts disappear

A text should be gone after one day. How do you do this with a billion texts?

**First idea:** start a timer for each text. With millions of timers, this is a lot of work, and they are lost when a server restarts.

**Better:** do two things, one now and one later.

### Now: check when reading

Every time someone opens a text, we compare the time. If `expires_at` has passed, we answer 404, even if the text still exists in storage.

So for the user, the text disappears at **exactly** the right time.

### Later: clean up

A job runs every few minutes. It finds expired texts and really deletes them.

If the job is late by an hour, no user notices. We only pay for some gigabytes a little longer.

```mermaid
flowchart TD
    A["Find 500 expired texts"] --> B["Delete the files in storage"]
    B --> C["Delete the rows in MySQL"]
    C --> D{"Are there more?"}
    D -->|"Yes"| A
    D -->|"No"| E["Wait for the next run"]
```

**Why delete the file first?** If we deleted the row first and then crashed, nobody would know that the file exists. It would stay forever. The other way round, the row is still there, and the job tries again. Deleting a file twice does no harm.

So the file comes first in both cases, when saving **and** when deleting. But the reasons differ. When saving, we avoid a link without a text. When deleting, we avoid a file that nobody remembers.

### Files that nobody knows

A crash while saving can leave a file without a row. Once a day, a second job looks for files that are older than a day and have no row, and deletes them.

Why older than a day? A newer file may belong to a text that is being saved right now.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Object storage is down | New texts fail with a clear error. Popular small ones still come from Redis |
| MySQL primary fails | The replica takes over |
| Redis is down | Read from storage. It is slower, but works |
| Someone saves thousands of texts | Rate limiter: for example, 10 per minute for each user |
| Someone saves stolen passwords or viruses | A "report" button, automatic checks and fast removal |
| A private text is requested by a stranger | Answer 404, so that they do not learn that it exists |

A website that shows what strangers write needs rules and people who check reports. It is a part of the design that is easy to forget.

**One more danger:** never show the text as a web page. Someone could save a text with JavaScript in it, and it would run in the browser of every reader. This is called **XSS**. Always show it as plain text.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Ask: how large can a text be? Expiry? Private texts? |
| 5 to 10 min | Maths: few requests, but 18 TB |
| 10 to 20 min | API, table and simple design. Explain why the text leaves MySQL |
| 20 to 35 min | The order of saving. How texts expire |
| 35 to 45 min | Private texts, abuse and failures |

**A good first sentence:** "It looks like a URL shortener, but the content is up to 100,000 times larger, so storage is the main question."

## Spring Boot connection

Saving a text:

```java
@Service
public class PasteService {

    private static final int MAX_BYTES = 10 * 1024 * 1024;

    private final TextStorage storage;        // our class around S3
    private final PasteRepository pastes;
    private final CodeMaker codes;

    public PasteService(TextStorage storage, PasteRepository pastes, CodeMaker codes) {
        this.storage = storage;
        this.pastes = pastes;
        this.codes = codes;
    }

    public String save(NewPaste request, Long ownerId) {
        byte[] text = request.content().getBytes(StandardCharsets.UTF_8);
        if (text.length > MAX_BYTES) {
            throw new PasteTooLargeException();
        }

        String code = codes.random();
        String objectKey = LocalDate.now() + "/" + code + ".gz";

        storage.saveCompressed(objectKey, text);                 // 1. the text
        pastes.save(new Paste(code, ownerId, objectKey,          // 2. the facts
                text.length, request.visibility(), request.expiresAt()));
        return code;
    }
}
```

- We measure **bytes**, not characters. One character can need up to 4 bytes.
- The method has no `@Transactional`. Otherwise it would hold a database connection while it waits for the slow storage.

The cleaning job:

```java
@Component
public class PasteCleaner {

    private final PasteRepository pastes;
    private final TextStorage storage;

    public PasteCleaner(PasteRepository pastes, TextStorage storage) {
        this.pastes = pastes;
        this.storage = storage;
    }

    @Scheduled(fixedDelay = 300_000)
    @SchedulerLock(name = "cleanPastes", lockAtMostFor = "PT10M")
    public void deleteExpired() {
        List<Paste> expired = pastes.findTop500ByExpiresAtBefore(Instant.now());
        for (Paste paste : expired) {
            storage.delete(paste.getObjectKey());   // the file first
            pastes.delete(paste);                   // then the row
        }
    }
}
```

- `findTop500` takes a small group at a time, so that the database is not overloaded.
- `@SchedulerLock` is **ShedLock** from the Consensus lesson. Only one of our servers does the cleaning.
- If more than 500 texts expire in 5 minutes, repeat the loop until nothing is left. With 1 million per day, you need this.

**A setting that you need:** JSON bodies are not limited by the setting for file uploads. Also set a maximum size in your gateway or in Nginx, so that huge requests are stopped early.

## Real-world example

**Pastebin** and **GitHub Gist** are well-known services of this kind. Our design is an illustration with standard parts, and not a description of their systems.

You meet the same pattern everywhere: email attachments, documents in Google Drive and photos in a chat. Small facts are in a database, and large content is in object storage.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Text in object storage | Cheap, almost endless space | Two systems that can disagree |
| Text first, then facts | No broken links | Some forgotten files to clean up |
| Check at reading, delete later | Exact for users, easy for us | Expired texts use space for a while |
| Only small texts in Redis | Good use of memory | Large texts are a bit slower |

**Could you do it without your own cleaning job?** S3 can delete files after a number of days by itself. This works if you offer only a few fixed times, such as 1, 7 or 30 days. The rows in MySQL still need cleaning.

## Confusion trap

### Mistake 1: "Delete the row first, because it is quick"
**Wrong idea:** The file can be deleted later.
**Correct idea:** If the job crashes in between, nobody knows about the file any more. Delete the file first.

### Mistake 2: "Unlisted is the same as private"
**Wrong idea:** Nobody finds the link, so it is private.
**Correct idea:** Anyone who gets the link can read an unlisted text. A private text needs a login and a check of the owner.

### Mistake 3: "Put everything into Redis to be fast"
**Wrong idea:** More caching is better.
**Correct idea:** One large text can push out a thousand small popular ones. Cache only small texts.

## Interview tip

**Question:** "How is Pastebin different from a URL shortener?"

**A strong answer:**

> The short codes work in the same way. The difference is the size. A link has about 100 bytes, but a text can have 10 MB. With 1 million texts of 10 KB per day, we get about 18 TB in five years. So I keep only the facts in MySQL and the texts in object storage. I save the text first and then the row, so that a link never points to nothing. Expired texts are refused when someone reads them, and a background job deletes them later.

**Follow-up questions:**

- "Why not use the database's `TEXT` type?" It works for a small system. With many terabytes, backups and memory become a problem.
- "How do you count how often a text was read?" Through a queue, as in the URL shortener.
- "Could you use a CDN?" Yes, for public texts. Never for private ones, and the copy must not live longer than the text.

## Key takeaways

1. Pastebin is a URL shortener with **large content**, and the size changes the design.
2. Keep **facts** in MySQL and **texts** in object storage.
3. When saving, store the **text first** and then the row.
4. When deleting, delete the **file first** and then the row.
5. Refuse expired texts when they are read, and clean up later.
6. Put only small, popular texts into Redis.
7. **Unlisted** is not private. Private texts need a check of the owner.
8. Show foreign text only as plain text, never as a web page.

## Quick check

### Which number shapes this design: requests per second or storage?
Storage. There are only about 100 reads per second, but 18 TB of text in five years.

### Why do we save the text before the row?
If we crash in between, there is only a forgotten file. The other order would give a link without a text.

### A text expired one minute ago, and the cleaning job has not run yet. What does a reader see?
A 404. We check the time at every read.

### Why does the cleaning job delete the file before the row?
The row tells us where the file is. If the row were gone first, a crash would leave the file forever.

### Why do 10 MB texts not belong in Redis?
One of them uses as much memory as 1,000 normal texts.

### How do large texts reach the user without blocking our threads?
With a pre-signed URL. The browser downloads them directly from object storage.

## Next

**Notification Service.** So far, users came to us. Now we must reach **them**, by email, text message and push. Next, you will design a system that depends on other companies, and they can be slow or fail.
