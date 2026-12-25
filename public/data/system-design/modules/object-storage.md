## What and why

Users want to upload profile photos. Where should we put them?

**First idea: save them on the server's disk.** It works on your laptop. But in production, we have several servers behind a load balancer:

1. The user uploads a photo. The request goes to server 1, which saves it on its own disk.
2. The user refreshes the page. The request goes to server 2.
3. Server 2 has no such file. The photo is missing.

If server 1 is replaced, the photo is gone forever.

**Second idea: save them in MySQL.** Now every server can find them. But 1 million photos of 2 MB each is 2 TB. Backups become very slow, and big files push useful data out of the database's memory.

> **In one minute:** Object storage is a service made for files. You give it a file and a name, and it keeps the file safely on many disks. Your database stores only the name. The files travel directly between the user and the storage, not through your server.

Think of a cloakroom at a theatre. You hand over your coat and get a small ticket. You keep the ticket in your pocket, not the coat. In our system, the database keeps the ticket.

## How it works

The best-known object storage is **Amazon S3**. Google Cloud Storage and Azure Blob Storage are similar. There are three words to learn:

| Word | Meaning | Example |
| :--- | :--- | :--- |
| **Bucket** | A container for files | `myshop-photos` |
| **Key** | The full name of a file | `avatars/42/8f1c.jpg` |
| **Object** | The file and some facts about it | The photo, its type and its size |

### There are no real folders

`avatars/42/8f1c.jpg` looks like a file inside two folders. It is really one long name with slashes in it. The website of the storage service shows folders only to help you.

### You replace files, you do not edit them

On your laptop, you can change one word in the middle of a file. In object storage, you normally upload the whole file again. This suits photos and videos, which rarely change.

It would be a bad place for a database, which changes small pieces all the time.

### Why is it so safe?

The service keeps your data on several disks, usually in more than one building. If a disk breaks, nothing is lost. But if **you** delete a file by mistake, it is gone, unless you turned on **versioning**, which keeps old versions.

## The three-part rule

Almost every app with photos or videos uses this design:

1. **Facts** go in the database: who uploaded it, when, and the key.
2. **Files** go in object storage.
3. **Users download** through a CDN.

```mermaid
flowchart TD
    U["User"] -->|"Who owns this photo?"| A["Spring Boot"]
    A --> D[("MySQL: the key only")]
    U -->|"Give me the photo"| C["CDN"]
    C -->|"Only the first time"| S["Object storage: the file"]
```

A row in the database is tiny:

| id | user_id | object_key | size |
| :--- | :--- | :--- | :--- |
| 901 | 42 | `avatars/42/8f1c.jpg` | 1.8 MB |

## Do not send files through your server

The obvious way to upload is: phone → Spring Boot → S3. Let's see what this costs.

Suppose 200 people upload a 5 MB photo at the same time:

- `200 × 5 MB = 1 GB` comes into your server.
- Then the same 1 GB goes out again to S3.
- On slow phones, each upload takes 20 seconds. That keeps 200 threads busy, and 200 is Tomcat's default maximum. Nobody else can use your app.

Your server is only a messenger here. It adds nothing.

### Better: a permission slip

The phone can upload directly to S3, if your server gives it permission. The permission is a special link that works for a few minutes. It is called a **pre-signed URL**.

Think of a visitor pass. It opens one door, for a short time, and then it stops working.

```mermaid
sequenceDiagram
    participant P as Phone
    participant S as Spring Boot
    participant O as Object storage
    P->>S: May I upload a 2 MB JPEG?
    Note over S: Check login, type and size
    S-->>P: Yes, use this link for 5 minutes
    P->>O: Upload the photo directly
    O-->>P: Saved
    P->>S: I am finished
    S->>O: Is the file there? How big?
    S-->>P: Your photo is ready
```

Your server handles only small messages. The heavy work happens between the phone and S3.

**Why does the server check at the end?** The phone might say "finished" when it is not. Never trust the client.

## Very large files

Suppose someone uploads a 500 MB video. At 90%, the connection drops, and they must start again. That is frustrating.

The answer is a **multipart upload**:

1. Cut the file into parts, for example 50 parts of 10 MB.
2. Upload several parts at once.
3. If part 19 fails, send only part 19 again.
4. Tell the storage, "All parts are there. Join them."

```mermaid
flowchart TD
    A["Video: 500 MB"] --> B["50 parts of 10 MB"]
    B --> C["Upload several parts at once"]
    C --> D{"Did a part fail?"}
    D -->|"Yes"| E["Send only that part again"]
    E --> D
    D -->|"No"| F["Join the parts"]
```

**Clean up:** if a user gives up halfway, the parts stay there, and you keep paying for them. Set a rule that deletes unfinished uploads after a few days.

## Private files

Profile photos may be public. Bank statements may not.

- Keep the bucket **private**, so nobody can open files directly.
- When a user wants their statement, your server checks that it belongs to them.
- Then it creates a pre-signed **download** link that works for one minute.

**Remember:** anyone who has the link can use it until it expires. So keep the time short.

A public bucket with private files is one of the most common causes of data leaks. New S3 buckets block public access by default. Leave it that way.

## Spring Boot connection

Use the AWS library `software.amazon.awssdk:s3`:

```java
@Service
public class UploadService {

    private static final long MAX_BYTES = 5 * 1024 * 1024;
    private static final Map<String, String> TYPES = Map.of(
            "image/jpeg", ".jpg",
            "image/png", ".png");

    private final S3Presigner presigner;

    public UploadService(S3Presigner presigner) {
        this.presigner = presigner;
    }

    public UploadLink createLink(long userId, String type, long bytes) {
        if (!TYPES.containsKey(type) || bytes <= 0 || bytes > MAX_BYTES) {
            throw new InvalidUploadException();
        }

        String key = "avatars/" + userId + "/" + UUID.randomUUID() + TYPES.get(type);

        PutObjectRequest file = PutObjectRequest.builder()
                .bucket("myshop-photos")
                .key(key)
                .contentType(type)
                .contentLength(bytes)
                .build();

        PresignedPutObjectRequest link = presigner.presignPutObject(r -> r
                .signatureDuration(Duration.ofMinutes(5))
                .putObjectRequest(file));

        return new UploadLink(link.url().toString(), key);
    }
}
```

- We allow only two types and at most 5 MB.
- **We** choose the key. Never use the file name from the user. Two users may both send `photo.jpg`, and one would replace the other.
- The type and size are part of the signature. If the phone sends something different, S3 refuses it.
- The link stops working after 5 minutes.

You also need to create an `S3Presigner` bean with your region.

**One more setting:** if a **website** uploads directly to S3, the browser asks S3 for permission first. You must allow your website in the bucket's **CORS** settings. Many people lose hours on this.

**To try it on your laptop**, use **MinIO** or **LocalStack**. They behave like S3 and run in Docker.

## Real-world example

This is an illustrative photo app:

1. The phone asks for a link and uploads the original photo directly.
2. S3 sends a message: "A new file has arrived."
3. A worker reads the message and makes three smaller sizes.
4. The small versions are saved back to S3.
5. Users see the small versions through the CDN.

Notice how many earlier lessons are in here: a message queue, a CDN and unique IDs.

## Trade-offs

| Where | Good | Bad |
| :--- | :--- | :--- |
| Server's disk | Easy and fast | Other servers cannot see it. Lost with the server |
| MySQL | One transaction for facts and file | Big, slow backups. Expensive |
| Object storage | Almost no size limit, very safe, cheap | Slower than a local disk. Cannot edit in place |

**One new problem:** the database and the storage can disagree. For example, a file was uploaded, but the user closed the app before the row was saved. Run a daily job that finds and deletes files that no row points to.

## Confusion trap

### Mistake 1: "Saving to the server's disk works fine"
**Wrong idea:** It works on my laptop, so it works in production.
**Correct idea:** With two servers, the other one does not have the file. New containers also start with an empty disk.

### Mistake 2: "The app checks the file type, so we are safe"
**Wrong idea:** The check on the phone is enough.
**Correct idea:** Anyone can call your API without your app. Check on the server too, and look at the real file after the upload.

### Mistake 3: "I can move a folder quickly"
**Wrong idea:** Renaming `old/` to `new/` is one small step.
**Correct idea:** There are no real folders. In a normal bucket, each file must be copied to a new key and then deleted.

## Interview tip

**Question:** "How would you handle photo uploads for millions of users?"

**A strong answer:**

> I would keep photos in object storage such as S3, and only the key and facts in the database. The app asks my server for permission, and the server checks the user, the type and the size. Then it returns a pre-signed URL that works for a few minutes. The phone uploads directly to S3, so my servers never carry the file. After that, a worker creates smaller sizes, and users download through a CDN. Large videos use multipart upload.

**Follow-up questions:**

- "How do you protect private files?" Keep the bucket private, check permission and create a short download link.
- "What about uploads that are never finished?" A lifecycle rule deletes them after a few days.
- "Why not store files in MySQL?" Backups and memory suffer, and it costs more.

## Key takeaways

1. Do not keep uploads on a server's own disk or in MySQL.
2. **Object storage** keeps files by name, in buckets, and copies them for safety.
3. There are no real folders, and files are replaced as a whole.
4. Facts go in the database, files in object storage, and downloads through a CDN.
5. A **pre-signed URL** lets the phone upload directly, for a short time.
6. **Multipart upload** sends large files in parts, so only failed parts are repeated.
7. Keep private buckets private, and use short download links.
8. Choose the key yourself, and check the type and size on the server.

## Quick check

### Two servers are running, and photos are saved on their own disks. What goes wrong?
The other server does not have the file, so the photo is sometimes missing.

### What does the database store about a photo?
Its key and some facts, such as the owner, the size and the date. Not the photo itself.

### What is a pre-signed URL?
A link that allows one action, such as uploading one file, for a short time.

### Why not send uploads through Spring Boot?
The server would carry every file twice, and slow uploads would keep its threads busy.

### A 500 MB upload fails at part 19 of 50. What must be sent again?
Only part 19.

### Why should you not use the file name that the user sends?
Two users may send the same name, and one file would replace the other. Create a unique key instead.

## Next

**WebSockets, SSE and Polling.** So far, the browser always asks first. But in a chat, the server must speak first. Next, you will learn how to send news to a user the moment it happens.
