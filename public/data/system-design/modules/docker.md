## What and why

Your Spring Boot app runs perfectly on your laptop. You copy the JAR file to a server and start it. It crashes.

The server has Java 17, but you used Java 21. A tool is missing. The time zone is different. You say the sentence that every developer has said once: "But it works on my computer."

**First idea:** write a long page of instructions. Install this, then that, then change this setting. Somebody forgets step 9, and it fails again.

**Better idea:** do not send only the app. Send the app **together with everything it needs**.

> **In one minute:** Docker packs your app, the right Java version and all tools into one package, called an image. Every computer with Docker can start it, and it behaves the same everywhere. A running image is called a container.

Think of shipping. In the past, workers loaded boxes, barrels and sacks one by one. Then came the shipping container. The ship does not care what is inside. Every container fits on every ship, train and truck.

**What new problem does it bring?** You must learn to build good packages. A bad one is huge, slow to build or unsafe. This lesson shows you how to avoid that.

## Four words to know

| Word | What it is | Compare it to Java |
| :--- | :--- | :--- |
| **Dockerfile** | A text file with the steps to build the package | Source code |
| **Image** | The finished package. It never changes | A class |
| **Container** | A running image | An object |
| **Registry** | A place on the internet to store images | Maven Central |

From one class, you can create many objects. From one image, you can start many containers.

```mermaid
flowchart TD
    A["Dockerfile"] -->|"docker build"| B["Image: shop:1.4"]
    B -->|"docker push"| C["Registry"]
    C -->|"docker pull"| D["Server"]
    D -->|"docker run"| E["Container 1"]
    D -->|"docker run"| F["Container 2"]
```

The commands that you will use most:

```bash
docker build -t shop:1.4 .
docker run -p 8080:8080 shop:1.4
docker ps
docker logs <container>
docker stop <container>
```

- `-t shop:1.4` gives the image a name and a version.
- The dot at the end means "use the files in this folder".
- `-p 8080:8080` connects a port of your computer with a port of the container. The **left** number is your computer, and the right one is the container.

Without `-p`, the app runs, but you cannot reach it from your browser. A container is closed by default.

## A container is not a small computer

Before containers, people used **virtual machines**. A virtual machine is a complete computer inside your computer, with its own operating system.

| | Virtual machine | Container |
| :--- | :--- | :--- |
| What is inside | App and a whole operating system | App and its tools |
| Size | Often several GB | Often 100 to 400 MB |
| Start | Up to minutes | Often under a second |
| Separation | Very strong | Good, but weaker |

A virtual machine is a house with its own water and power. Containers are flats in one building. They have their own doors, but they share the pipes.

What do containers share? The **kernel**, which is the heart of the operating system. Linux gives each container its own view: its own files, its own processes and its own network. It also limits how much memory and CPU a container may use.

**A detail:** the container may start within a second, but your Spring Boot app inside still needs its usual time.

**And on Windows or Mac?** Docker Desktop starts a small Linux in the background, and the containers run there.

## Images are made of layers

Every step in a Dockerfile creates a **layer**. Docker keeps finished layers. If nothing has changed in a step, it uses the old layer again. This is called the **build cache**.

There is one important rule: **if one layer changes, all layers after it are built again.**

Look at this first version:

```dockerfile
COPY . .
RUN mvn package
```

You change one line of Java. The first step has changed, so everything after it runs again. Maven downloads all libraries once more, and that takes minutes.

Now a better order:

```dockerfile
COPY pom.xml .
RUN mvn dependency:go-offline
COPY src ./src
RUN mvn package
```

```mermaid
flowchart TD
    A["pom.xml: rarely changes"] -->|"from the cache"| B["Libraries: rarely change"]
    B -->|"from the cache"| C["src: you changed one line"]
    C -->|"build again"| D["Package the app"]
```

The libraries are loaded again only when `pom.xml` changes.

**The rule:** put what rarely changes at the top, and what changes often at the bottom. When you get dressed, you also put on your shirt before your jacket. To change the jacket, you do not have to take off the shirt.

## Build in one image, run in another

To **build** the app, you need Maven and the full JDK. To **run** it, you need only Java's runtime (JRE) and one JAR file.

If you leave the tools inside, the image is large. And every tool that you do not need is one more thing that an attacker could use.

The solution is a **multi-stage build**: the first part builds, and the second takes only the result.

```mermaid
flowchart TD
    A["Part 1: Maven, JDK, source code"] --> B["app.jar"]
    B -->|"Only this file is copied"| C["Part 2: JRE and app.jar"]
    C --> D["Small final image"]
    A --> E["Thrown away"]
```

## Where does the data go?

A container can be deleted at any time. Everything that was written inside is then **gone**.

For your app, this is good. It should be stateless anyway. But for MySQL, it would be a disaster.

A **volume** is a storage place outside of the container:

```bash
docker run -v shop_data:/var/lib/mysql -e MYSQL_ROOT_PASSWORD=dev mysql:8.4
```

MySQL writes to `/var/lib/mysql`, but in reality, the data is in the volume `shop_data`. You can delete the container and start a new one with the same volume, and everything is still there.

A container is like a hotel room. When you leave, it is cleaned. What you want to keep belongs in your own suitcase.

## Spring Boot connection

A good Dockerfile for a Spring Boot app with Maven:

```dockerfile
# Part 1: build
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B package -DskipTests

# Part 2: run
FROM eclipse-temurin:21-jre
WORKDIR /app
RUN useradd --system --no-create-home shop
COPY --from=build /app/target/*.jar app.jar
USER shop
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "app.jar"]
```

Line by line:

- `FROM` chooses the image that we start from. A second `FROM` starts part 2.
- `-DskipTests` skips the tests here, because they should already have run. You will see where in the last lesson.
- `useradd` and `USER` create a normal user. By default, the app would run as **root**, the most powerful user. If somebody breaks in, they should have as few rights as possible.
- `COPY --from=build` takes only the JAR file from part 1.
- `EXPOSE` is only a note for readers. You still need `-p`.
- `MaxRAMPercentage=75` lets Java use up to 75% of the container's memory for its objects. The default is only 25%. The rest is needed for threads and other things.

If more than one JAR file is in `target`, the copy step fails. In that case, write the exact name.

**Do not copy everything.** A file called `.dockerignore` lists what stays outside:

```
target
.git
.env
```

The last line is important. Passwords must **never** go into an image. Everyone who can load the image can read them, even if a later step deletes the file. Give passwords when you start the container:

```bash
docker run -p 8080:8080 -e SPRING_DATASOURCE_PASSWORD=... shop:1.4
```

**Without a Dockerfile:** Spring Boot can also build an image by itself, with `./mvnw spring-boot:build-image`. It follows most of these rules for you.

## Real-world example

A new developer joins a team. Their project needs Java 21 and FFmpeg to convert videos. This is an illustrative example.

**Before:** they spend two days installing things. On their Mac, FFmpeg has a different version than on the server, and one test fails for a strange reason.

**With Docker:** they run one command and have the same Java, the same FFmpeg and the same settings as everybody else. The very same image also runs on the test server and in production.

This last point is the real gain. You do not test one thing and release another. **You release exactly what you tested.**

## Trade-offs

| Good | Bad |
| :--- | :--- |
| It runs the same everywhere | One more tool to learn |
| Starts quickly, many fit on one server | Weaker separation than virtual machines |
| Old versions are easy to bring back | Images need updates for security problems |
| Nothing to install on the server but Docker | Finding errors needs new habits |

**When to use it:** for almost every backend app that runs on a server.

**When not to:** for a tiny script on your own computer, or if your hosting service takes your JAR file directly.

**Keep images up to date.** An image never changes, and neither do its security holes. Build it again regularly with a fresh base image.

## Confusion trap

### Mistake 1: "Image and container are the same"
**Wrong idea:** I changed a file in the container, so the image has changed.
**Correct idea:** The image never changes. Your change is only in this one container, and it is lost when you delete it. Change the Dockerfile and build again.

### Mistake 2: "The data is safe, because the container is still there"
**Wrong idea:** MySQL is running, so nothing can happen.
**Correct idea:** When the container is deleted, for example for an update, its data is gone. Use a volume.

### Mistake 3: "The version `latest` is always the newest"
**Wrong idea:** I write `latest`, and everything is up to date.
**Correct idea:** It is only a name. Two servers with `latest` may run different versions. Use exact versions, such as `shop:1.4`.

## Interview tip

**Question:** "What is the difference between a container and a virtual machine?"

**A strong answer:**

> A virtual machine contains a whole operating system with its own kernel. It is large and starts slowly, but it is very well separated. A container shares the kernel with the host and has only the app and its libraries inside. So it is small, starts quickly, and many fit on one server. The separation is weaker. In the cloud, we often use both: containers that run on virtual machines.

**Follow-up questions:**

- "How do you make an image smaller?" With a multi-stage build and a small base image that has only the JRE.
- "Why is your build slow?" Probably the source code is copied before the libraries are loaded, so the cache does not help.
- "Where do you put passwords?" Never in the image. Give them at the start, or use a secret store.

## Key takeaways

1. Docker packs the app **with everything it needs**.
2. A **Dockerfile** builds an **image**, and a running image is a **container**.
3. Containers share the **kernel**, so they are small and start fast.
4. Put rarely changed steps **first**, so that the build cache helps.
5. Use a **multi-stage build**, and leave the build tools behind.
6. Data that must survive belongs in a **volume**.
7. Never put **passwords** into an image, and do not run as root.
8. Release exactly the image that you **tested**, with an exact version.

## Quick check

### What is the difference between an image and a container?
An image is the finished package and never changes. A container is a running copy of it.

### You start a container, but the browser cannot reach it. What did you probably forget?
The option `-p`, which connects a port of your computer with the container.

### Why do we copy `pom.xml` before the source code?
The libraries are then loaded only when `pom.xml` changes, and not after every change in the code.

### You delete a MySQL container without a volume. What happens to the data?
It is gone.

### Why does the final image not contain Maven?
Maven is needed only for building. Without it, the image is smaller and safer.

### In `-p 9000:8080`, which address do you open in your browser?
`http://localhost:9000`. The left number belongs to your computer.

## Next

**Docker Compose.** Your app rarely runs alone. It needs MySQL, Redis and maybe Kafka. Starting four containers by hand is no fun. Next, you will start them all with one command.
