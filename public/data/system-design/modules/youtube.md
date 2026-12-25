## What and why

Someone uploads a video of 2 GB. An hour later, people watch it on a large TV, on a laptop and on an old phone in a moving train. It starts within two seconds and rarely stops.

A photo app moves small files. Here, everything is about **size**:

- The upload takes minutes and may break in the middle.
- The original file is too large for most viewers.
- The internet connection of a viewer changes all the time.

> **In one minute:** The original video goes directly into object storage. Workers then turn it into several qualities and cut each one into short pieces. A CDN delivers the pieces. The player picks the right quality for every piece, depending on how fast the connection is.

Think of a restaurant that serves one dish in three sizes. If you are very hungry, you order a large plate. If your appetite gets smaller, the next plate is small. You never have to wait for a plate that you cannot finish.

## What must it do?

### Functional requirements

1. Upload a video of up to several gigabytes.
2. Watch a video on any device and with any connection.
3. See the title, the description and the number of views.

Search, comments and recommendations are left out. Each would be a design of its own.

### Non-functional requirements

- **Starts fast:** within about 2 seconds.
- **Plays smoothly:** better a worse picture than a stop.
- **Uploads survive problems:** a break at 90% must not mean starting again.
- **A delay after uploading is fine:** a few minutes until the video is ready.

## Estimation

Assumptions:

- 500 hours of video are uploaded per day. One hour is about 2 GB.
- 5 million people watch for 1 hour per day. One hour of watching is about 1 GB.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Originals per day | 500 × 2 GB | **1 TB** |
| With all qualities | About 3.5 times as much | **3.5 TB per day** |
| Per year | 3.5 TB × 365 | About **1.3 PB** |
| Watched per day | 5 million × 1 GB | **5 PB** |
| Per second | 5 PB / 100,000 | 50 GB, or **400 gigabits** |
| Busiest time | × 3 | **1,200 gigabits per second** |

(1 PB is 1,000 TB.)

**So we need:**

- Watching moves 5,000 times more data than uploading.
- No normal server can send 1,200 gigabits per second. A **CDN** must do almost all of it.
- The number of requests is small. This is a problem of **bandwidth**, and not of requests.

## API design

Uploading takes three steps, as in the Object Storage lesson:

```http
POST /api/v1/videos
{ "title": "My trip to Goa", "sizeBytes": 2147483648 }

HTTP/1.1 201 Created
{
  "videoId": "v_9f3k",
  "uploadId": "up_771",
  "partSizeBytes": 10485760
}
```

1. The app starts the upload and gets a video ID.
2. It sends parts of 10 MB directly to object storage, with pre-signed URLs.
3. It says that it is finished: `POST /api/v1/videos/v_9f3k/complete`.

Watching:

```http
GET /api/v1/videos/v_9f3k

{
  "title": "My trip to Goa",
  "status": "READY",
  "playlistUrl": "https://cdn.example/v_9f3k/master.m3u8"
}
```

The answer contains no video. It contains only the address of a **playlist** on the CDN.

## Data model

MySQL keeps the facts:

```sql
CREATE TABLE videos (
    id          VARCHAR(20) PRIMARY KEY,
    owner_id    BIGINT NOT NULL,
    title       VARCHAR(100) NOT NULL,
    status      VARCHAR(12) NOT NULL,
    seconds     INT NULL,
    views       BIGINT NOT NULL DEFAULT 0,
    created_at  TIMESTAMP NOT NULL,
    KEY idx_owner (owner_id, created_at)
);
```

The `status` tells us how far the video is:

```mermaid
stateDiagram-v2
    [*] --> UPLOADING
    UPLOADING --> PROCESSING: Upload finished
    PROCESSING --> READY: First qualities are done
    PROCESSING --> FAILED: The file is broken
```

Object storage keeps the files:

- `originals/v_9f3k/source.mp4`
- `videos/v_9f3k/master.m3u8`, which is the playlist
- `videos/v_9f3k/720p/piece_0001.ts`, and so on

## Simple design

```mermaid
flowchart TD
    A["Creator"] --> S["Spring Boot"]
    S --> O["Object storage: video.mp4"]
    V["Viewer"] --> S
```

The server receives the file, stores it and sends it to everyone who wants to watch. With 10 videos and 20 viewers, this works.

## What breaks as traffic grows

1. **The server is a bottleneck.** Each video passes through it twice, and slow connections block threads for minutes.
2. **One size does not fit everyone.** A 4K video cannot play on a slow phone connection. It stops every few seconds.
3. **Converting takes too long.** Turning one hour of 4K video into other qualities can take a computer a few hours.
4. **Distance.** A viewer in Mumbai loads from a server in America.
5. **Counting views.** A popular video gets thousands of views per second, all on one row.

## Final architecture

There are two separate paths. They have almost nothing to do with each other:

```mermaid
flowchart TD
    subgraph UP["Uploading"]
        A["Creator"] --> O["Storage: originals"]
        O --> K["Kafka: new video"]
        K --> W["Many converting workers"]
        W --> P["Storage: small pieces"]
    end
    subgraph DOWN["Watching"]
        V["Viewer"] --> C["CDN"]
        C --> P
        V --> S["Spring Boot: title, address"]
        S --> D[("MySQL and Redis")]
    end
```

- **Uploading** is slow work and runs in the background.
- **Watching** must be fast and comes almost only from the CDN.
- Our Spring Boot servers never touch a video. They handle only small texts.

If all converting workers stop, people can still watch. Only new videos take longer.

## Deep dive 1: converting quickly

### Why do we have to convert?

A **codec** is a method to make a video small. Phones, cameras and TVs use different ones, and not every device understands all of them. People also need different sizes.

So we create several versions of each video:

| Quality | About how much data per second | For |
| :--- | :--- | :--- |
| 360p | 1 megabit | Weak phone connection |
| 720p | 3 megabits | Phone and laptop |
| 1080p | 6 megabits | TV |
| 4K | 20 megabits | Large TV |

This is called **transcoding**. A common free program for it is **FFmpeg**.

### One worker is too slow

Suppose one minute of video takes 2 minutes to convert. Then an hour of video takes **2 hours**. The creator is not happy.

But minute 1 does not depend on minute 40. So we can work on them at the same time:

```mermaid
flowchart TD
    A["Video: 60 minutes"] --> B["Cut into 60 parts of 1 minute"]
    B --> C["Worker 1"]
    B --> D["Worker 2"]
    B --> E["... Worker 30"]
    C --> F["Put the parts in order"]
    D --> F
    E --> F
    F --> G["Ready"]
```

With 30 workers, each gets 2 parts, and each part takes 2 minutes. So it takes about **4 minutes** and not 120.

It is like washing dishes. One person needs an hour, but six people need ten minutes.

**Where can you cut?** Not everywhere. To save space, a video stores one full picture now and then, and in between only what has changed. You must cut at a full picture. Otherwise the part cannot be shown by itself. Such a full picture is called a **keyframe**.

### Show something early

Start with 360p and 720p. When they are ready, the video becomes `READY`, and people can watch it. 1080p and 4K follow later. That is why new videos on many sites are a bit blurry at first.

### When a worker crashes

Each part is one message in Kafka. If a worker crashes, another one does this part again. The result has the same file name, so it just replaces the unfinished one. Nothing is damaged by doing it twice.

## Deep dive 2: smooth playing

### Why not one large file?

Suppose the phone downloads one file in 1080p. Then the train enters an area with a weak signal. The download becomes slower than the video, and the picture stops.

### Small pieces in several qualities

We cut each quality into pieces of about 4 seconds. The **playlist** is a small text file that lists all qualities and pieces.

The **player** then decides for every single piece:

```mermaid
sequenceDiagram
    participant P as Player
    participant C as CDN
    P->>C: Playlist, please
    C-->>P: 360p, 720p, 1080p
    P->>C: Piece 1 in 720p
    C-->>P: Arrived quickly
    P->>C: Piece 2 in 1080p
    C-->>P: Arrived slowly (tunnel)
    P->>C: Piece 3 in 360p
    C-->>P: Arrived in time
    Note over P: The video never stopped
```

This is called **adaptive bitrate streaming**. The two common formats are **HLS** and **DASH**.

Note who decides: the **player**, and not the server. Only the player knows how fast its connection is right now. For our servers and the CDN, the pieces are just normal files. That is why this is so easy to scale.

The player also loads some pieces ahead, for example the next 30 seconds. This is the **buffer**. It hides short problems.

**Why not load the whole video?** Many people stop after 10 seconds. The rest would be wasted.

### Why the CDN works so well here

- The pieces never change, so they can be kept for a long time.
- Popular videos are watched by many people in the same city.
- The first viewer in a city waits a bit longer, and all others get the copy.

**When a new video suddenly becomes popular**, many edge servers ask our storage at the same moment. An extra CDN layer in the middle collects these questions and asks only once. It is called an **origin shield**.

## Counting views

This is the same problem as with clicks and likes, and it has the same solution:

1. The player reports, "This person has watched for 30 seconds."
2. The message goes to Kafka.
3. A worker collects thousands of them and adds them to MySQL as one number.

The number is a little old. That is why the views of a new video sometimes stay the same for a while and then jump.

If creators are paid by views, count more carefully. One person who presses "refresh" 100 times must not count as 100 viewers.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| The connection breaks while uploading | Send only the missing parts again |
| The file is broken | After 2 or 3 attempts, set it to `FAILED` and tell the creator |
| A converting worker crashes | Another worker does this part |
| MySQL is down | Titles come from Redis. Videos that are playing continue |
| One CDN company has a problem | Large sites use two and switch between them |
| Many uploads at once | The queue gets longer. Start more workers |

The fourth line is a nice result of our two paths. A video that is playing needs only the CDN. Our whole backend could be down for a minute, and many viewers would not notice.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: upload and watch. No search, no comments |
| 5 to 10 min | Maths: 1 TB in, 5 PB out per day. So it is about the CDN |
| 10 to 20 min | API, table and two separate paths |
| 20 to 35 min | Converting in parallel, then small pieces |
| 35 to 45 min | Views, failures and costs |

**Draw uploading and watching as two separate parts from the beginning.** This one decision makes everything clear.

## Spring Boot connection

Our Spring Boot app handles only facts. When the upload is finished:

```java
@Service
public class VideoService {

    private final VideoRepository videos;
    private final OutboxRepository outbox;
    private final OriginalStorage originals;    // our class around S3

    public VideoService(VideoRepository videos, OutboxRepository outbox,
                        OriginalStorage originals) {
        this.videos = videos;
        this.outbox = outbox;
        this.originals = originals;
    }

    public void uploadFinished(String videoId, String uploadId, long userId) {
        Video video = videos.findByIdAndOwnerId(videoId, userId)
                .orElseThrow(VideoNotFoundException::new);
        originals.joinParts(video.getId(), uploadId);
        startProcessing(video.getId());
    }

    private void startProcessing(String videoId) {
        // Changes the status and saves the message in one transaction
        outbox.saveWithStatusChange(videoId, VideoStatus.PROCESSING, "video-uploaded");
    }
}
```

- We check that the video belongs to this user.
- `joinParts` tells the storage to put the parts together. This is a call to another system, so it is not inside a database transaction.
- `saveWithStatusChange` is our own method. It uses the **outbox** from the Distributed Transactions lesson. So we can never have a video that says "processing" while no worker knows about it.

A converting worker calls FFmpeg as a separate program:

```java
@KafkaListener(topics = "video-parts", groupId = "converters", concurrency = "2")
public void convert(VideoPart part) throws Exception {
    Path input = storage.download(part.inputKey());
    Path output = Files.createTempFile("part", ".ts");

    Process process = new ProcessBuilder(
            "ffmpeg", "-y", "-i", input.toString(),
            "-vf", "scale=-2:" + part.height(),
            "-c:v", "libx264", "-c:a", "aac", output.toString())
            .inheritIO()
            .start();

    if (!process.waitFor(10, TimeUnit.MINUTES)) {
        process.destroyForcibly();
        throw new ConversionTimeoutException(part);
    }
    if (process.exitValue() != 0) {
        throw new ConversionFailedException(part);
    }
    storage.upload(output, part.outputKey());
}
```

- We pass the arguments as a **list**, and never as one long text. So nobody can hide a command in a file name.
- There is a time limit, because a broken file could keep FFmpeg busy forever.
- `scale=-2:720` means a height of 720, and a width that fits.
- Kafka expects a worker to come back regularly. For work that takes minutes, raise `max.poll.interval.ms`. Otherwise Kafka thinks that the worker is dead and gives its work to another.
- Also delete the temporary files afterwards.

You do not have to do this yourself. Cloud companies offer converting as a service, such as **AWS Elemental MediaConvert**.

## Real-world example

**YouTube** created **Vitess**, a system that splits MySQL over many servers, and shared it publicly. You met its name in the Sharding lesson. So even YouTube used MySQL for its facts, not something exotic.

The rest of our design is an illustration with standard parts. The ideas of small pieces, several qualities and a CDN are common to almost all video sites. You can see it yourself. Open the developer tools of your browser while a video plays, and look at the network tab. You will find many small files.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Several qualities | Smooth playing for everyone | 3.5 times more storage |
| Small pieces | Quality can change at any time | Many small files |
| Converting in the background | Quick answer after uploading | The video is not ready at once |
| CDN | Speed everywhere | It is probably the largest cost |

**Saving money:** most videos are watched very rarely. Do not create 4K versions for them, and move old originals to cheaper storage.

## Confusion trap

### Mistake 1: "Send the video through Spring Boot"
**Wrong idea:** The server controls everything, so it sends the file.
**Correct idea:** It would need 1,200 gigabits per second. It should send only the address, and the CDN sends the video.

### Mistake 2: "One good MP4 file is enough"
**Wrong idea:** Store it in 1080p, and everybody is happy.
**Correct idea:** With a slow connection, it stops all the time. You need several qualities in small pieces.

### Mistake 3: "The server chooses the quality"
**Wrong idea:** The server knows the user's connection.
**Correct idea:** Only the player sees how quickly each piece arrives. So the player decides.

## Interview tip

**Question:** "How does a video play smoothly on a bad connection?"

**A strong answer:**

> After the upload, workers create several qualities, such as 360p, 720p and 1080p, and cut each into pieces of about 4 seconds. The player first loads a playlist with all of them. For each piece, it measures how fast the download was, and chooses the quality of the next one. If the connection gets worse, the picture gets worse too, but the video does not stop. The pieces are normal files, so a CDN can deliver them from nearby.

**Follow-up questions:**

- "How do you convert a long video quickly?" Cut it at keyframes and let many workers convert the parts at the same time.
- "How is a live stream different?" The pieces are created while the event happens. So everything must be done within seconds.
- "How do you protect paid videos?" Encrypt the pieces and give the key only to people who have paid. This is called **DRM**.

## Key takeaways

1. Separate **uploading** from **watching**. They have different problems.
2. Watching moves far more data than uploading. The **CDN** does the main work.
3. Upload large files in **parts**, directly to object storage.
4. **Transcoding** creates several qualities. Many workers do it at the same time.
5. Cut the video into pieces of about **4 seconds**.
6. The **player** chooses the quality for each piece.
7. Publish lower qualities first, so that people can watch early.
8. Your own servers handle only titles, addresses and numbers.

## Quick check

### Which part of the system sends the most data?
The CDN. In our example, 5 PB per day are watched, but only 1 TB is uploaded.

### Why do we create several qualities?
Devices and connections differ. A 4K video would stop all the time on a weak phone connection.

### Who decides which quality is loaded next?
The player, because only it knows how fast the last pieces arrived.

### A video has 60 parts, and each takes 2 minutes to convert. How long do 20 workers need?
Each worker gets 3 parts, so about 6 minutes.

### The upload breaks after 1.8 of 2 GB. What happens?
Only the missing parts are sent again, because the file is uploaded in parts of 10 MB.

### Our database is down for one minute. Do playing videos stop?
Usually not. The pieces come from the CDN, and the player already has the playlist.

## Next

**Uber.** Videos never change, so we could copy them everywhere. Next, you will work with the opposite: 100,000 cars whose positions change every four seconds.
