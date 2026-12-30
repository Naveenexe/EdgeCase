## What and why

In the last lesson, you packed your app into a container. But your shop also needs MySQL and Redis. So you type:

1. Create a network, so that the containers can find each other.
2. Start MySQL, with a password, a volume and a port.
3. Start Redis.
4. Wait until MySQL is ready.
5. Start your app, with five settings.

Every new developer in your team has to do the same. One wrong letter, and nothing works.

**First idea:** write the commands into a text file and copy them each time. This is long, and nobody keeps it up to date.

**Better idea:** describe the result in one file, and let a tool do the work.

> **In one minute:** Docker Compose starts several containers together. You describe them in one file called `compose.yaml`. Then `docker compose up` starts everything, and `docker compose down` removes it again. It is made for development and tests on one computer.

Think of a recipe for a whole menu. You do not call each cook separately. You hand over one sheet, and everyone knows what to prepare and in which order.

**What new problem does it bring?** Containers now have to find each other and wait for each other. The two most common mistakes of beginners are exactly here. You will see both.

## Your first file

```yaml
services:
  mysql:
    image: mysql:8.4
    environment:
      MYSQL_DATABASE: shop
      MYSQL_ROOT_PASSWORD: devpassword
    volumes:
      - mysql_data:/var/lib/mysql

  redis:
    image: redis:7

  app:
    build: .
    ports:
      - "8080:8080"

volumes:
  mysql_data:
```

- `services` lists the containers. The names `mysql`, `redis` and `app` are chosen by you.
- `image` takes a finished image from the internet.
- `build: .` builds an image from the Dockerfile in this folder.
- `environment` gives settings to the container.
- `ports` opens a door to your computer.
- `volumes` keeps the data of MySQL, as you learned in the last lesson.

The commands:

| Command | What it does |
| :--- | :--- |
| `docker compose up -d` | Start everything in the background |
| `docker compose ps` | What is running? |
| `docker compose logs -f app` | Show the log of the app |
| `docker compose up -d --build` | Build the app again and start it |
| `docker compose down` | Stop and remove the containers |
| `docker compose down -v` | The same, **and delete the data** |

Be careful with the last one. The `-v` also removes the volumes, and your test data is gone.

## How do containers find each other?

Compose creates a private network for your project. In it, each container can be reached by its **name**:

```mermaid
flowchart TD
    B["Your browser"] -->|"localhost:8080"| A["app"]
    subgraph N["Private network of Compose"]
        A -->|"mysql:3306"| M[("mysql")]
        A -->|"redis:6379"| R["redis"]
    end
```

The app uses `jdbc:mysql://mysql:3306/shop`. The second `mysql` is not a mistake. It is the name of the container.

This is a small form of **Service Discovery**. You do not need to know any IP address. Compose gives every name an address.

**Do you see that MySQL has no `ports`?** Containers in the same network can reach each other without it. You need `ports` only if something **outside** wants to connect, such as your browser or a database tool on your laptop.

## Trap number one: localhost

On your laptop, the app used `localhost:3306` for MySQL. You put it into a container, and suddenly: "Connection refused."

Why? **`localhost` always means "myself".** Inside a container, it means this container. And there is no MySQL in the container of the app.

```mermaid
flowchart TD
    A["The app says localhost:3306"] --> B["Looks inside its own container"]
    B --> C["No MySQL here: connection refused"]
    D["The app says mysql:3306"] --> E["Compose knows this name"]
    E --> F["Reaches the MySQL container"]
```

If you say "my kitchen" in your own flat, you mean your kitchen. If you say it as a guest in another flat, there is a different kitchen, or none.

Here is the whole rule:

| Who is calling? | Address of MySQL |
| :--- | :--- |
| The app in a container | `mysql:3306` |
| The app in your IDE, outside of Docker | `localhost:3306`, and MySQL needs `ports` |

## Trap number two: started is not ready

You want MySQL to start before the app. So you write:

```yaml
app:
  depends_on:
    - mysql
```

The app still crashes sometimes. Why? This setting only waits until the MySQL container has **started**. But MySQL then needs some seconds to prepare its files, before it can answer.

It is like a restaurant. The door is open, but the stove is still cold.

The solution is a **health check**. You tell Compose how to find out whether MySQL is really ready:

```yaml
mysql:
  image: mysql:8.4
  healthcheck:
    test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1"]
    interval: 5s
    retries: 20

app:
  depends_on:
    mysql:
      condition: service_healthy
```

```mermaid
sequenceDiagram
    participant C as Compose
    participant M as MySQL
    participant A as App
    C->>M: Start
    C->>M: Are you ready?
    M--xC: Not yet
    Note over M: Prepares its files
    C->>M: Are you ready?
    M-->>C: Yes
    C->>A: Start
    A->>M: Connect
    M-->>A: Welcome
```

You have met this idea before. It is close to the **readiness** check that you will use in Kubernetes.

**This helps only at the start.** If MySQL restarts later, Compose does not restart your app. So your app should be able to connect again by itself. The connection pool of Spring Boot does this.

## Spring Boot connection

### The complete file

```yaml
services:
  mysql:
    image: mysql:8.4
    environment:
      MYSQL_DATABASE: shop
      MYSQL_USER: shop
      MYSQL_PASSWORD: ${DB_PASSWORD}
      MYSQL_ROOT_PASSWORD: ${DB_ROOT_PASSWORD}
    ports:
      - "127.0.0.1:3306:3306"
    volumes:
      - mysql_data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1"]
      interval: 5s
      timeout: 3s
      retries: 20

  redis:
    image: redis:7
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 10

  app:
    build: .
    ports:
      - "8080:8080"
    depends_on:
      mysql:
        condition: service_healthy
      redis:
        condition: service_healthy
    environment:
      SPRING_DATASOURCE_URL: jdbc:mysql://mysql:3306/shop
      SPRING_DATASOURCE_USERNAME: shop
      SPRING_DATASOURCE_PASSWORD: ${DB_PASSWORD}
      SPRING_DATA_REDIS_HOST: redis

volumes:
  mysql_data:
```

- `${DB_PASSWORD}` comes from a file called `.env` next to it. This file does **not** belong in Git. Put an example without real passwords there, such as `.env.example`.
- `127.0.0.1:3306:3306` opens MySQL only for your own computer, and not for others in the same Wi-Fi.
- `SPRING_DATASOURCE_URL` replaces `spring.datasource.url` from your `application.yml`. Spring Boot understands this way of writing.

So your `application.yml` can keep `localhost` for work in the IDE, and Compose replaces it in the container. You do not have to change any code.

### What most developers really do

Building an image after every change is slow. So many people run only **the helpers** in Docker, and the app in the IDE:

```bash
docker compose up -d mysql redis
```

Now you can use the debugger and restart quickly.

From version 3.1, Spring Boot makes this even easier. Add this to your `pom.xml`:

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-docker-compose</artifactId>
    <scope>runtime</scope>
    <optional>true</optional>
</dependency>
```

When you start your app in the IDE, Spring Boot looks for `compose.yaml`, starts the containers and sets the addresses for MySQL and Redis by itself. For this, your file should contain only the helpers, and not the app.

For automatic tests, look at **Testcontainers**. It starts a fresh MySQL for your tests and removes it afterwards.

## Real-world example

A project needs MySQL, Redis and Kafka. This is an illustrative example.

**Before:** the instructions had three pages. A new developer needed a whole day. Two people had different versions of MySQL, and one error appeared only on one of the two laptops.

**After:** the file `compose.yaml` is in the Git repository, next to the code. The instructions have two lines: "Install Docker. Run `docker compose up -d`."

There is one more advantage. If somebody needs a newer Redis, they change one line in the file. Everybody gets it with the next `git pull`.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| One command starts everything | Only for **one** computer |
| Everybody has the same versions | If this computer fails, everything is gone |
| Easy to read and to learn | No automatic growing with more traffic |
| You can throw it away and start again | Many containers need a lot of memory |

**When to use it:** for development, for tests and for small tools inside a company.

**When not to:** for an important shop with many users. It must survive the failure of a server and release new versions without a break. That is the job of Kubernetes or a similar service.

Can a small website run with Compose on one server? Yes, many do. You only have to accept that it is offline when this server has a problem.

## Confusion trap

### Mistake 1: "MySQL is on localhost"
**Wrong idea:** It worked in the IDE, so it must work in the container.
**Correct idea:** In a container, `localhost` is the container itself. Use the name of the service, such as `mysql`.

### Mistake 2: "`depends_on` waits until MySQL is ready"
**Wrong idea:** I wrote it down, so the order is safe.
**Correct idea:** By default, it waits only for the start. Add a health check and `condition: service_healthy`.

### Mistake 3: "I have to open every port"
**Wrong idea:** Without `ports`, the app cannot reach MySQL.
**Correct idea:** In the same network, containers can always reach each other. Open only what you need from outside.

## Interview tip

**Question:** "Your app works in the IDE, but in Docker it cannot connect to the database. What do you check?"

**A strong answer:**

> First I look at the address. In a container, localhost means the container itself, so the app must use the service name, for example mysql, port 3306. Then I check whether MySQL was ready when the app started. A plain depends_on waits only for the start, so I add a health check. After that, I check the user, the password and the name of the database. The logs of both containers usually show which of these it is.

**Follow-up questions:**

- "Where is the data of MySQL?" In a named volume. It survives `docker compose down`, but not `down -v`.
- "Would you use Compose in production?" For something small on one server, maybe. For many servers, I would use Kubernetes or a cloud service.
- "How can two projects both use port 3306?" Change the left number of one, for example `3307:3306`.

## Key takeaways

1. **Compose** starts several containers with one file and one command.
2. Containers find each other by their **service name**.
3. In a container, **`localhost`** means the container itself.
4. **Started is not ready.** Use a health check.
5. Open **ports** only for access from outside.
6. `down` keeps your data, and **`down -v` deletes it**.
7. Put `compose.yaml` into Git, but never real passwords.
8. Compose is for **one computer**. For more, you need something like Kubernetes.

## Quick check

### The app runs in a container. Which address does it use for the service `mysql`?
`mysql:3306`. The name of the service is the name of the computer.

### And if the app runs in your IDE, outside of Docker?
`localhost:3306`, and the port must be opened with `ports`.

### Why does the app sometimes crash at the start, although `depends_on` is there?
MySQL has started, but it is not ready yet. A health check solves this.

### What is the difference between `down` and `down -v`?
Both remove the containers. With `-v`, the data in the volumes is deleted too.

### Does Redis need `ports` so that the app can use it?
No. Both are in the same private network.

### Why is Compose not enough for a large shop?
Everything runs on one computer. If it fails, the whole shop is offline.

## Next

**AWS Basics.** On your laptop, everything runs now. But your users cannot visit your laptop. Next, you will learn how to rent computers, databases and storage in the cloud.
