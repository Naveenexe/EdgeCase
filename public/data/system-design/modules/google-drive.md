## What and why

You change one sentence in a document on your laptop. A few seconds later, the new version is on your phone.

You already know how to store large files: object storage and pre-signed URLs. But now files **change**, and they live on many devices. That brings new questions:

- One sentence changed in a file of 50 MB. Do we send all 50 MB again?
- How does your phone find out that something is new?
- What if two people change the same file at the same time?

> **In one minute:** Files are cut into blocks of 4 MB. Each block gets a fingerprint. Only blocks with a new fingerprint are uploaded. A database remembers which blocks belong to which version. Other devices ask, "What has changed since my last visit?" and load only the new blocks.

Think of a thick folder with 100 pages. If you correct page 25, you do not copy the whole folder. You replace one page.

## What must it do?

### Functional requirements

1. Upload and download files of up to several gigabytes.
2. Keep the files on all devices up to date.
3. Show old versions and bring them back.
4. Share files with others, either for reading or for changing.
5. Work offline and catch up later.

### Non-functional requirements

- **Never lose a file.** This is the most important promise.
- **Never silently destroy someone's work.**
- **Send as little as possible.** Many people have slow connections.
- **Changes arrive soon,** within some seconds.

**What we leave out:** typing together in one document, where you see each other's cursor. That is **Google Docs**, and it needs a completely different design. Say this at the beginning of the interview.

## Estimation

Assumptions:

- 10 million users, with 5 GB each.
- An average file is 1 MB.
- Each user changes 10 files per day.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Files in total | 10 million × 5 GB | **50 PB** |
| Number of files | 10 million × 5,000 | **50 billion** |
| Facts about files | 50 billion × 200 bytes | **10 TB** |
| Changes | 100 million / 100,000 seconds | **1,000 per second** |

**So we need:**

- 50 PB belong in object storage.
- 10 TB of facts need several database servers. We split them **by user**.
- The facts are 5,000 times smaller than the files. So we treat them separately, as in Pastebin.

## API design

Uploading takes three steps. In the first, the app sends only the fingerprints:

```http
POST /api/v1/files/77/check
{ "blocks": ["a1f3...", "9bc2...", "77de..."] }

HTTP/1.1 200 OK
{
  "missing": [ { "hash": "77de...", "uploadUrl": "https://storage..." } ]
}
```

The server says, "I already have the first two. Send me only the third."

In the second step, the app uploads this block directly to the object storage. The third step creates the new version:

```http
POST /api/v1/files/77/versions
{
  "basedOnVersion": 4,
  "blocks": ["a1f3...", "9bc2...", "77de..."]
}
```

Other devices ask for news:

```http
GET /api/v1/changes?after=99400

{
  "changes": [ { "changeId": 99401, "fileId": 77, "version": 5 } ],
  "next": 99401
}
```

## Data model

```sql
CREATE TABLE files (
    id              BIGINT PRIMARY KEY,
    owner_id        BIGINT NOT NULL,
    folder_id       BIGINT NULL,
    name            VARCHAR(255) NOT NULL,
    current_version INT NOT NULL,
    deleted_at      TIMESTAMP NULL
);

CREATE TABLE version_blocks (
    file_id  BIGINT NOT NULL,
    version  INT NOT NULL,
    position INT NOT NULL,
    hash     CHAR(64) NOT NULL,
    PRIMARY KEY (file_id, version, position)
);

CREATE TABLE permissions (
    file_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    role    VARCHAR(10) NOT NULL,
    PRIMARY KEY (file_id, user_id)
);

CREATE TABLE changes (
    user_id   BIGINT NOT NULL,
    change_id BIGINT NOT NULL,
    file_id   BIGINT NOT NULL,
    version   INT NOT NULL,
    PRIMARY KEY (user_id, change_id)
);
```

- `version_blocks` is a list, like a recipe: "Version 5 consists of these blocks, in this order."
- `changes` is a diary for each user. Every change gets the next number.
- The blocks themselves are in object storage. The fingerprint is their name.

## Simple design

```mermaid
flowchart TD
    L["Laptop"] --> A["Spring Boot"]
    P["Phone"] --> A
    A --> D[("MySQL: names, folders")]
    A --> S["Object storage: whole files"]
```

Every change uploads the whole file. The phone asks every few seconds whether there is something new. For your family's photos, this is good enough.

## What breaks as traffic grows

1. **Wasted data.** One sentence costs 50 MB up and 50 MB down on each other device.
2. **Expensive versions.** 20 versions of a 100 MB file need 2 GB, although they are almost the same.
3. **Lost work.** Asha and Ravi change the same file. Whoever saves last destroys the work of the other.
4. **Too many questions.** 10 million devices that ask every 5 seconds make **2 million requests per second**, and almost all answers are "nothing new".

## Final architecture

```mermaid
flowchart TD
    L["Laptop"] -->|"1. Fingerprints"| F["File service"]
    L -->|"2. New blocks"| S["Object storage"]
    L -->|"3. New version"| F
    F --> D[("MySQL, split by user")]
    F --> K["Kafka: file changed"]
    K --> N["Notification service"]
    N -->|"Something is new"| P["Phone"]
    P -->|"What changed?"| F
    P -->|"New blocks"| S
```

- The **file service** handles only facts.
- **Blocks** go directly between the devices and the storage.
- The **notification service** keeps a connection to each device that is online.

## Deep dive 1: blocks and fingerprints

### Cut the file

The app on your laptop cuts each file into blocks of 4 MB. A file of 50 MB has 13 blocks.

### Give each block a fingerprint

A **hash** is a short text that is calculated from the content. We use **SHA-256**:

- The same content always gives the same hash.
- If only one letter changes, the hash is completely different.
- Two different blocks with the same hash are practically impossible.

It is like a fingerprint of a person. It is small, but it tells you exactly who it is.

### Send only what is new

You change one word in block 7:

```mermaid
flowchart TD
    A["File with 13 blocks"] --> B["Calculate 13 fingerprints"]
    B --> C["Ask the server: which are new?"]
    C --> D["Only block 7"]
    D --> E["Upload 4 MB, not 50 MB"]
    E --> F["Save version 5: old blocks and the new block 7"]
```

This one idea solves four problems:

| Problem | Solution |
| :--- | :--- |
| Slow uploads | Only changed blocks are sent |
| Broken connections | Continue with the next missing block |
| Expensive versions | 20 versions share almost all blocks |
| Damaged data | Calculate the fingerprint again after downloading, and compare |

Versions 4 and 5 look like this. They share almost everything:

```mermaid
flowchart TD
    V4["Version 4"] --> A["Blocks 1 to 6"]
    V4 --> O["Old block 7"]
    V4 --> C["Blocks 8 to 13"]
    V5["Version 5"] --> A
    V5 --> N["New block 7"]
    V5 --> C
```

Let's calculate the third one. A file of 100 MB has 20 versions, and each changes one block: `100 + 19 × 4 = 176 MB`. That is much better than 2,000 MB.

### Its weak point

Suppose you insert one letter at the **beginning** of the file. Then everything moves by one place, and **all** blocks change.

A cleverer way does not cut after exactly 4 MB, but at certain patterns in the content. If something moves, the cuts move with it. This is called **content-defined chunking**. In an interview, one sentence about it is enough.

### Can users share blocks?

If 1,000 people store the same film, do we need to keep it 1,000 times? With fingerprints, once would be enough. This saves money, but it has a risk.

If somebody only knows a fingerprint, could they say, "I have this block", and get a file that they never owned? To prevent this, share blocks only between the files of **one user**, or check that the user has really uploaded the block.

## Deep dive 2: two people, one file

Asha and Ravi both have version 4. Asha is on a plane without internet, and Ravi is in the office. Both make changes.

The app always sends: "My change is based on version 4."

```mermaid
sequenceDiagram
    participant R as Ravi
    participant F as File service
    participant A as Asha
    Note over R,A: Both have version 4
    R->>F: New version, based on 4
    F-->>R: Fine, this is version 5
    A->>F: New version, based on 4
    F-->>A: 409: the current one is 5
    Note over A: Save as a separate copy
    A->>F: New file: report (Asha's copy)
    F-->>A: Saved
```

This is called **optimistic locking**. In JPA, you get it with `@Version`. In SQL:

```sql
UPDATE files SET current_version = 5
WHERE id = 77 AND current_version = 4;
```

If no row was changed, someone else was faster.

**Why do we not merge both versions?** For a text file, a program could try, as Git does. For a photo or an Excel file, it cannot. So we keep **both** files and let the people decide. A second copy is a little annoying, but lost work is much worse.

## How do devices find out?

### Asking all the time is wasteful

We saw it above: 2 million requests per second for nothing.

### A small tap on the shoulder

Each device that is online keeps one connection open. When something changes, it gets a tiny message: "There is news." Then it asks what is new:

1. The phone remembers the last number that it has seen: 99400.
2. It asks, "What came after 99400?"
3. It gets the list of changed files.
4. It loads the missing blocks.
5. It remembers the new number.

**Why does the message not contain the change itself?** Because messages can get lost. The diary cannot. If the phone was off for a week, it asks for everything after 99400 and gets it all. It is the same idea as catching up in the WhatsApp lesson.

## Sharing

Before **every** access, the server checks the permission. This includes the moment when it creates a download link for a block.

- A **viewer** may only read.
- An **editor** may change.
- The **owner** may also share and delete.

If a folder is shared, everything inside it is shared too. So we also have to look at the folders above. As this is needed very often, we keep the result in a cache for a short time.

**Be careful when you remove someone's access.** The cache must be cleared at once, and download links should live for only a few minutes.

## Deleting

You delete a file. May we delete its blocks too? **No.** Another version or another file could use the same ones.

1. First, mark the file as deleted. It goes to the bin for 30 days.
2. After that, delete its rows.
3. A slow job looks for blocks that no version uses any more.
4. Only blocks that have been unused for some days are really deleted.

Why wait in the fourth step? Someone could be uploading a new version right now that uses this old block.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| The connection breaks while uploading | Continue with the missing blocks |
| The app stops before step 3 | Blocks exist without a version. The cleaning job finds them |
| A block arrives damaged | The fingerprint does not match, so load it again |
| The message to the phone gets lost | The phone also asks every few minutes, and after each start |
| MySQL is down for one group of users | Others are not affected. Local files can still be opened |
| Someone deletes everything by accident | Bring it back from the bin or from old versions |

**An attack to think about:** a virus encrypts all files on a laptop, and the app dutifully uploads the broken ones. Old versions save the user here. If thousands of files change within a minute, the app should stop and ask.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: files, not typing together. Sharing and versions |
| 5 to 10 min | Maths: 50 PB of files, 10 TB of facts |
| 10 to 20 min | API with three steps, and the tables |
| 20 to 35 min | Blocks and fingerprints, then two people with one file |
| 35 to 45 min | How devices find out, permissions, deleting |

**Draw version 4 and version 5 as two lists of blocks** that share almost everything. This picture explains half of the design.

## Spring Boot connection

Saving a new version:

```java
@Service
public class VersionService {

    private final FileRepository files;
    private final VersionBlockRepository versionBlocks;
    private final ChangeLog changes;
    private final Permissions permissions;
    private final BlockStorage storage;

    public VersionService(FileRepository files, VersionBlockRepository versionBlocks,
                          ChangeLog changes, Permissions permissions, BlockStorage storage) {
        this.files = files;
        this.versionBlocks = versionBlocks;
        this.changes = changes;
        this.permissions = permissions;
        this.storage = storage;
    }

    @Transactional
    public int saveVersion(long userId, long fileId, NewVersion request) {
        permissions.requireEditor(userId, fileId);
        storage.requireUploadedBy(userId, request.blocks());

        int oldVersion = request.basedOnVersion();
        int newVersion = oldVersion + 1;

        if (files.moveToVersion(fileId, oldVersion, newVersion) == 0) {
            throw new VersionConflictException();        // becomes 409
        }

        versionBlocks.saveAll(VersionBlock.list(fileId, newVersion, request.blocks()));
        changes.record(fileId, newVersion);              // for everyone with access
        return newVersion;
    }
}
```

- First we check the permission, and then we check that all blocks really exist and belong to this user.
- `moveToVersion` is the update with `WHERE current_version = :oldVersion`.
- The version, its blocks and the entry in the diary are saved together, or not at all.
- `requireUploadedBy` should read from our own database. Do not ask the object storage while a transaction is open.

Calculating a fingerprint in Java:

```java
public static String fingerprint(byte[] block) {
    try {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(block);
        return HexFormat.of().formatHex(hash);
    } catch (NoSuchAlgorithmException e) {
        throw new IllegalStateException(e);   // SHA-256 is part of every Java version
    }
}
```

## Real-world example

**Dropbox** has explained publicly that its app cuts files into blocks of up to 4 MB, and identifies them with SHA-256. If two people change a file at the same time, it creates a "conflicted copy". You may have seen this name on your own computer.

You also use this idea every day with **Git**. Git names each content by its hash, and stores the same content only once.

The rest of our design is an illustration, and not a description of Google's systems.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Blocks and not whole files | Little data, cheap versions | A more complicated app |
| 4 MB for each block | A good middle | Small changes still cost 4 MB |
| Copies when there is a conflict | Nobody loses work | Users must tidy up sometimes |
| Tiny messages and then asking | Safe, even after a week offline | One more request |
| Keep old versions | A rescue in an emergency | More storage |

**Smaller blocks?** With 64 KB, a small change costs less. But one gigabyte would then have 16,000 fingerprints to store and compare.

## Confusion trap

### Mistake 1: "Google Drive and Google Docs are the same problem"
**Wrong idea:** Both are about documents and several people.
**Correct idea:** Drive handles **files** and complete versions. Docs handles single **letters** while several people type. For that, special methods such as operational transformation are needed.

### Mistake 2: "The last one who saves wins"
**Wrong idea:** The newest version is the right one.
**Correct idea:** It could destroy hours of work without anybody noticing. Check which version it was based on, and keep both.

### Mistake 3: "If a file is deleted, delete its blocks"
**Wrong idea:** The file is gone, so clean up at once.
**Correct idea:** Other versions may use the same blocks. Delete only what nobody uses any more.

## Interview tip

**Question:** "A user changes one word in a 50 MB file. What is sent?"

**A strong answer:**

> The app cuts the file into blocks of 4 MB and calculates a SHA-256 hash for each. It sends the list of hashes, and the server answers which ones it does not have yet. That is only one block, so 4 MB are uploaded directly to object storage. Then the app creates a new version, which is a list of 12 old blocks and the new one. Other devices get a short message and load only the new block.

**Follow-up questions:**

- "What if a letter is inserted at the beginning?" With fixed blocks, all of them change. Content-defined chunking solves this.
- "How do you split the database?" By owner, because most requests are about one user's files. Shared files need an extra list for the other users.
- "How do you search inside files?" A background worker reads each new version and fills a search engine.

## Key takeaways

1. Keep **facts** in MySQL and **blocks** in object storage.
2. Cut files into **blocks** and give each a **fingerprint**.
3. Upload and download only what is **new**.
4. A **version** is only a list of blocks, so old versions are cheap.
5. "Based on version 4" shows whether someone else was faster. Then keep **both** files.
6. A tiny message wakes the device, and the **diary** tells it what is new.
7. Check the **permission** at every access.
8. Delete blocks only when no version uses them.

## Quick check

### Why do we send fingerprints before the blocks?
The server can tell us which blocks it already has. We upload only the missing ones.

### A file of 40 MB has 10 blocks. You change something in one of them. How much is uploaded?
One block, so 4 MB.

### Two people change version 4. What happens to the second one?
They get a conflict. Their work is saved as a separate copy.

### Your phone was off for a week. How does it catch up?
It asks for all changes after the last number it knows.

### Why does the server not delete blocks together with a file?
Other versions or files may still use them.

### Is this design suitable for typing together in one document?
No. It handles whole versions, and not single letters. Google Docs needs another method.

## Next

**Distributed Cache.** In almost every design, we wrote "Redis" and moved on. In the last case study, you will open this box and build such a cache yourself.
