## What and why

In the last lesson, we set timeouts and addresses in `application.yml`. That was one file in one service.

Now we have 20 services. Each runs in three places: on a developer's laptop, in testing and in production. The production database has a different address from the test database. That makes a lot of settings.

**First idea:** write the production settings inside the app. Then one day, the database address changes:

- You must change 20 projects, build them all again and release them all.
- Someone forgets one of them, and that service still uses the old database.
- The password is in the code, so everyone who can read the code can read the password.

> **In one minute:** Settings should live outside your code. Build your app once, and give it different settings in each place. A config server keeps the settings of all your services together. Passwords belong in a separate, safer place.

Think of a rental car. The car is the same everywhere. The driver adjusts the seat and the mirrors. You do not build a new car for every driver.

## Build once, run anywhere

You test version 1.4 of your app in the test environment. It works. Now you want **exactly this** version in production.

If you had to build it again with other settings, it would be a new build. It might be slightly different, and nobody has tested it.

So the rule is: **one build, many settings.**

```mermaid
flowchart TD
    B["One build: order-service 1.4"] --> D["Laptop: laptop settings"]
    B --> T["Testing: test settings"]
    B --> P["Production: production settings"]
```

## What is a setting, and what is a secret?

| Kind | Examples | Where |
| :--- | :--- | :--- |
| **Setting** | Timeouts, addresses, page size | Config server or files |
| **Secret** | Passwords, API keys, signing keys | A secret manager |

The difference: what happens if a stranger sees it? A timeout of 3 seconds is boring. A database password is a disaster.

**A secret manager** is a program that stores secrets encrypted. It controls who may read them and writes down who did. Examples are **HashiCorp Vault** and **AWS Secrets Manager**.

**Never put secrets in Git.** Git remembers everything. Even if you delete the password later, it is still in the history. If it happens, change the password at once. Deleting the line is not enough.

## How a config server works

A config server is a small service with one job: it gives other services their settings. The settings are often stored as files in a Git repository.

```mermaid
sequenceDiagram
    participant O as Order service
    participant C as Config server
    participant G as Git
    participant V as Secret manager
    O->>C: I am order-service, in production
    C->>G: Read the files
    G-->>C: Settings
    C-->>O: Your settings
    O->>V: May I have the DB password?
    V-->>O: Here it is
    Note over O: Now the app starts
```

Why Git? Because you can see **who** changed **what** and **when**. A colleague can check a change before it is used. And if something goes wrong, you can go back.

### How are the files combined?

There are several files, from general to specific:

| File | Used by |
| :--- | :--- |
| `application.yml` | All services |
| `order-service.yml` | The order service, everywhere |
| `order-service-prod.yml` | The order service, in production |

If the same setting is in more than one file, the **most specific** one wins. Suppose the general timeout is 3 seconds, and `order-service-prod.yml` says 2 seconds. In production, the order service uses 2 seconds.

It is like house rules. "Bedtime is 9 PM" is for everyone. "On holidays, it is 10 PM" is more specific, so it wins on holidays.

## Changing a setting while the app runs

You change a value in Git. Does the running app use it at once?

**No.** The app read its settings when it started. They are in its memory now. There are two ways to get the new value in:

### Way 1: restart the services one by one

You start new copies with the new settings, then stop the old ones. This is called a **rolling restart**, and users do not notice it.

- **Good:** easy, and safe for **every** kind of setting.
- **Bad:** takes a few minutes.

### Way 2: refresh while running

Spring can load some values again without a restart. You mark a class with `@RefreshScope`, and then call `POST /actuator/refresh`.

- **Good:** takes seconds.
- **Bad:** you must call it on **every** copy of the service. If you forget one, the copies behave differently. **Spring Cloud Bus** can tell all copies at once, but needs a message broker.
- **Bad:** it does not suit everything. A database connection pool is better changed with a restart.

```mermaid
flowchart TD
    A["You changed a setting in Git"] --> B{"Must it work within seconds?"}
    B -->|"No"| C["Rolling restart"]
    B -->|"Yes"| D{"Is it a simple value?"}
    D -->|"No, such as a database address"| C
    D -->|"Yes, such as a limit"| E["Refresh all copies"]
```

Choose the restart if you are not sure.

## What if the config server is down?

Services that are already running have their settings in memory, so they continue.

But **new** copies cannot start. Imagine a sale: traffic rises, and you want 10 more servers. All of them ask the config server for settings, and nobody answers.

So run at least two copies of it. And decide what a service should do without settings:

- **Stop with a clear error.** This is safer in production. A service with wrong settings can do real damage.
- **Continue with built-in values.** This is handy on a laptop.

## Spring Boot connection

### The config server

It is a small Spring Boot app with `spring-cloud-config-server`:

```java
@SpringBootApplication
@EnableConfigServer
public class ConfigServerApplication {

    public static void main(String[] args) {
        SpringApplication.run(ConfigServerApplication.class, args);
    }
}
```

```yaml
server:
  port: 8888
spring:
  cloud:
    config:
      server:
        git:
          uri: https://github.com/myshop/settings.git
          default-label: main
```

### A service that uses it

The order service needs `spring-cloud-starter-config`:

```yaml
spring:
  application:
    name: order-service
  profiles:
    active: prod
  config:
    import: "configserver:http://config-server:8888"
```

- `name` and `profiles` decide which files it gets.
- If the config server cannot be reached, the app does not start. On a laptop, you can write `optional:configserver:` instead, and it starts anyway.
- In real projects, set the profile from outside, with the environment variable `SPRING_PROFILES_ACTIVE`. Otherwise "prod" is fixed inside your build.

A value that can be refreshed:

```java
@RestController
@RefreshScope
public class CartLimitController {

    private final int maxItems;

    public CartLimitController(@Value("${cart.max-items:10}") int maxItems) {
        this.maxItems = maxItems;
    }

    @GetMapping("/cart/limit")
    public int limit() {
        return maxItems;
    }
}
```

- `:10` is the value to use when the setting is missing.
- After a refresh, Spring creates this object again with the new value.

**Protect `/actuator/refresh`.** It must not be open to the internet.

## Do you need a config server at all?

Often you do not. Spring Boot can read settings from **environment variables**, without any library. `SPRING_DATASOURCE_URL` sets `spring.datasource.url`.

| Your situation | A good choice |
| :--- | :--- |
| One app | Environment variables |
| Kubernetes | Its own **ConfigMap** and **Secret** |
| Many Spring services without Kubernetes | Spring Cloud Config |

**About Kubernetes Secrets:** by default, they are only encoded, not encrypted. Encoding is like writing a word backwards. Anyone can read it. Limit who can see them, and turn on encryption or use a secret manager.

## Real-world example

This is an illustrative story. On a sale day, the payment company becomes slow. Orders pile up. The team wants to lower the timeout from 5 seconds to 2.

**With settings inside the code:** change, build, test and release. 40 minutes.

**With settings outside:**

1. An engineer changes one line in Git.
2. A colleague checks and approves it. 2 minutes.
3. A rolling restart brings the new value to all copies. 3 minutes.
4. The next day, everybody can see in Git what was changed, and why.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| All settings in one place | One more service to run |
| Every change is recorded | New copies need it to start |
| The same build everywhere | One wrong line can hurt many services |

Look at the last point. A setting can break your system just as badly as code. So check changes to settings with the same care.

## Confusion trap

### Mistake 1: "Our Git repository is private, so passwords are fine there"
**Wrong idea:** Private means safe.
**Correct idea:** Every developer, every laptop and every copy has them. Use a secret manager.

### Mistake 2: "I changed Git, so production has the new value"
**Wrong idea:** Services watch the file.
**Correct idea:** They read it when they start. You need a refresh or a restart.

### Mistake 3: "Every microservice project needs Spring Cloud Config"
**Wrong idea:** It is a must.
**Correct idea:** Environment variables or a ConfigMap are often enough, and there is less to run.

## Interview tip

**Question:** "How do you manage settings for many services and environments?"

**A strong answer:**

> I keep settings outside the code, so the same build runs in testing and production. On Kubernetes, I would use ConfigMaps for normal settings. Without it, a config server that reads from Git works well, because every change is recorded and reviewed. Passwords and keys go into a secret manager such as Vault, never into Git. To use a new value, I prefer a rolling restart, because it is safe for every kind of setting.

**Follow-up questions:**

- "A password was committed to Git. What now?" Change the password at once. Then clean the history.
- "What if the config server is down?" Running services continue, but new ones cannot start. So we run several copies.
- "Which file wins?" The most specific one, such as `order-service-prod.yml`.

## Key takeaways

1. Keep settings **outside** the code.
2. **Build once**, and use the same build everywhere.
3. A **config server** gives all services their settings, often from Git.
4. The most specific file wins.
5. **Secrets** belong in a secret manager, never in Git.
6. A running app does not notice changes by itself. Restart or refresh it.
7. Run more than one config server, or new copies cannot start.
8. For small projects, environment variables are enough.

## Quick check

### Why should you not build the app again for production?
It would be a new build that nobody has tested. Use the same one with other settings.

### `application.yml` says 3 seconds, and `order-service-prod.yml` says 2. Which one is used in production?
2 seconds, because the more specific file wins.

### Someone put a password into Git and deleted it a minute later. Is it safe now?
No. It is still in the history. The password must be changed.

### You changed a timeout in Git. Why does the app still use the old one?
It read the settings when it started. It needs a restart or a refresh.

### Which changes are better done with a restart than with a refresh?
Larger ones, such as the database address or the size of the connection pool.

## Next

**Timeouts and Retries.** You have finished Stage 3, and your system now has many parts. In Stage 4, you will learn how to keep it running when some of them fail, beginning with the two most important tools.
