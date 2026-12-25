## What and why

In the last lesson, we used logs to find out why one order failed. But we only looked because a customer had written to us. How long was it broken before that? Ten minutes? Two days?

We want to know first. And we do not want to read millions of log lines to find out.

> **In one minute:** Monitoring means measuring your system all the time, using a few important numbers. Alerting means waking a person up when these numbers show that users have a problem. Good alerts are rare, and each one needs action.

Think of a car. The dashboard shows the speed, the fuel and the temperature. You do not open the engine every five minutes. When a red light comes on, you stop.

## Metrics: numbers over time

A **metric** is a number that you measure again and again. For example, "errors per second", every 15 seconds.

Metrics are tiny. A log line describes **one** request in many words. A metric describes **all** requests with one number. That is why you can keep them for months.

| | Logs | Metrics |
| :--- | :--- | :--- |
| Tell you about | One event | All events together |
| Answer | "Why did order 42 fail?" | "How many orders fail now?" |
| Size | Large | Small |
| Good for alerts | Not really | Yes |

## The four golden signals

There are thousands of things you could measure. Google's engineers wrote publicly about the four that matter most for a service that has users:

| Signal | Question | In a restaurant |
| :--- | :--- | :--- |
| **Latency** | How long do requests take? | How long guests wait for food |
| **Traffic** | How many requests arrive? | How many guests come |
| **Errors** | How many fail? | How many plates are sent back |
| **Saturation** | How full is the system? | How many tables are taken |

**Saturation** often warns you early. If 19 of your 20 database connections are in use, nothing is broken yet. But it soon will be.

If you can build only one dashboard, show these four.

### Use percentiles again

You learned in the Latency lesson that averages lie. Here is another example:

- 98 requests take 20 ms.
- 2 requests take 10 seconds.

The average is `(98 × 20 + 2 × 10,000) / 100 = 219.6 ms`. That looks fine. But the **p99** is 10 seconds, and it shows you that some users have a terrible time.

## How good is good enough?

Nobody can promise 100%. Even your user's phone fails sometimes. So choose a goal. Three terms are used for this:

| Term | Meaning | Example |
| :--- | :--- | :--- |
| **SLI** | What you **measure** | 99.95% of requests worked this month |
| **SLO** | Your own **goal** | 99.9% should work |
| **SLA** | A **contract** with customers | Below 99.5%, they get money back |

The I stands for indicator, the O for objective and the A for agreement. Your own goal is stricter than your contract. So you notice a problem before it costs money.

### The error budget

If the goal is 99.9%, then 0.1% **may** fail. In a month of 30 days:

`30 × 24 × 60 = 43,200 minutes`, and 0.1% of that is **43 minutes**.

This is your **error budget**. Think of it like pocket money for the month:

- **Plenty left?** You can release new features quickly.
- **Almost used up?** Be careful. Work on stability first.

```mermaid
flowchart TD
    A["43 minutes for this month"] --> B{"How much is left?"}
    B -->|"A lot"| C["Release new features"]
    B -->|"Almost nothing"| D["Slow down and fix problems"]
```

It ends the old argument between "release faster" and "do not break anything". Both sides look at the same number.

Each extra nine is much harder:

| Goal | Allowed downtime per month |
| :--- | :--- |
| 99% | About 7 hours |
| 99.9% | About 43 minutes |
| 99.99% | About 4 minutes |

With 4 minutes, a person cannot even wake up and open a laptop. Everything must repair itself.

## From the app to your phone

```mermaid
flowchart TD
    A["Spring Boot counts requests"] --> B["Prometheus collects every 15 seconds"]
    B --> C["Grafana draws charts"]
    B --> D{"Is an alert rule true?"}
    D -->|"Yes, for 5 minutes"| E["Send a message to the engineer"]
```

- **Prometheus** visits each app every few seconds, reads its numbers and stores them.
- **Grafana** draws the charts.
- **Alertmanager** sends the alerts. It belongs to Prometheus.

Prometheus comes to **your app**, not the other way round. This has a nice side effect: if an app does not answer, Prometheus knows that something is wrong.

## Good alerts and bad alerts

Imagine your phone rings at 3 AM: "CPU at 85%". You look. All users are happy, and the pages are fast. You go back to bed, angry. The next night, it happens again.

After two weeks, you ignore the phone. Then a real problem comes, and nobody reacts. This is called **alert fatigue**.

**Alert on what users feel, not on what machines do:**

| Bad alert | Good alert |
| :--- | :--- |
| CPU is above 80% | More than 2% of requests fail for 5 minutes |
| One server restarted | p99 is above 2 seconds for 10 minutes |
| Memory is at 70% | No orders for 10 minutes on a normal evening |

A high CPU is not a problem by itself. You pay for the computer, so it may work.

Before you create an alert that wakes people, ask three questions:

```mermaid
flowchart TD
    A{"Do users notice it, or will they soon?"} -->|"No"| X["Put it on a dashboard"]
    A -->|"Yes"| B{"Must someone act now?"}
    B -->|"No"| Y["Create a ticket for tomorrow"]
    B -->|"Yes"| C{"Does the person know what to do?"}
    C -->|"No"| Z["Write instructions first"]
    C -->|"Yes"| D["Wake someone up"]
```

The instructions for an alert are called a **runbook**. At 3 AM, nobody thinks clearly, so a short list of steps helps a lot.

**Business numbers are great alerts.** "No orders for 10 minutes" finds problems that technical numbers miss. For example, the "Buy" button may be invisible after a design change. The servers would look perfectly healthy.

## Spring Boot connection

Add `spring-boot-starter-actuator` and `micrometer-registry-prometheus`:

```properties
management.endpoints.web.exposure.include=health,prometheus
management.server.port=9091
management.metrics.distribution.percentiles-histogram.http.server.requests=true
```

- `/actuator/prometheus` now shows all the numbers. Prometheus reads them there.
- `management.server.port=9091` puts it on a separate port. Block this port from the internet, because the numbers tell attackers a lot about your system.
- `percentiles-histogram` stores the times in groups, such as "up to 50 ms" and "up to 100 ms". Prometheus needs them to calculate p99.

**Micrometer** is the library that counts. It already measures web requests, memory and database connections. You can add your own business numbers:

```java
@Service
public class OrderMetrics {

    private final Counter created;

    public OrderMetrics(MeterRegistry registry) {
        this.created = Counter.builder("orders.created")
                .description("Orders that were created")
                .register(registry);
    }

    public void orderCreated() {
        created.increment();
    }
}
```

A rule in Prometheus could look like this:

```yaml
groups:
  - name: shop
    rules:
      - alert: TooManyErrors
        expr: |
          sum(rate(http_server_requests_seconds_count{status=~"5.."}[5m]))
          / sum(rate(http_server_requests_seconds_count[5m])) > 0.02
        for: 5m
        annotations:
          summary: "More than 2% of requests fail"
```

It divides the failed requests by all requests. If the result is above 0.02 for 5 minutes, someone gets a message.

### Be careful with labels

A **label** splits a metric into groups, such as `status="500"`. That is useful. But never use the user ID as a label.

Each different value creates a separate series of numbers. With 1 million users, you would have 1 million series, and Prometheus would run out of memory. This problem is called **high cardinality**. User IDs belong in logs.

## Real-world example

**Google's** engineers have published free books about this work, which is called **Site Reliability Engineering**. The golden signals and error budgets became popular through them.

An illustrative evening:

1. 19:02: A new version of the checkout is released.
2. 19:05: Errors rise from 0.1% to 4%.
3. 19:10: An alert goes off: "More than 2% of requests fail."
4. 19:12: The engineer opens the dashboard and sees that it began right after the release.
5. 19:14: The old version is back, and errors fall to 0.1%.

The problem lasted 12 minutes. That is over a quarter of the monthly budget of 43 minutes, although only 4% of the requests failed during that time. If you count failed **requests** instead of minutes, it used much less.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| You notice problems before users complain | Tools to run and learn |
| Metrics are small and cheap | They do not explain **why** |
| Clear goals help teams to decide | Bad alerts make people tired |

**How much do you need?** For a small project, begin with one free service that checks whether your site is up. Then add the golden signals.

## Confusion trap

### Mistake 1: "Alert when the CPU is above 80%"
**Wrong idea:** A busy server is a sick server.
**Correct idea:** If users are happy, it is no emergency. Alert on errors and slow pages.

### Mistake 2: "Add the user ID as a label"
**Wrong idea:** More details are always better.
**Correct idea:** Millions of values create millions of series and can crash Prometheus. Use logs for that.

### Mistake 3: "Average the p99 of all servers"
**Wrong idea:** Server A has 100 ms and server B has 900 ms, so together it is 500 ms.
**Correct idea:** Percentiles cannot be averaged. Combine the raw groups from all servers first, then calculate p99 from them.

## Interview tip

**Question:** "How would you monitor this service?"

**A strong answer:**

> I would start with the four golden signals: latency, traffic, errors and saturation, with p95 and p99 for latency. Spring Boot Actuator and Micrometer provide the numbers, Prometheus collects them, and Grafana shows them. I would set a goal, such as 99.9% of requests succeeding, and alert when we fail faster than our error budget allows. Alerts should be about what users feel, not about CPU. I would also watch a business number, such as orders per minute.

**Follow-up questions:**

- "What is the difference between an SLO and an SLA?" The SLO is our own goal. The SLA is a contract, and breaking it costs money.
- "How much downtime does 99.9% allow?" About 43 minutes in 30 days.
- "Metrics or logs?" Metrics show that something is wrong. Logs show why.

## Key takeaways

1. **Metrics** are numbers over time. They are small and good for alerts.
2. Watch four signals: **latency, traffic, errors and saturation**.
3. Use p95 and p99, not only the average.
4. **SLI** is what you measure, **SLO** is your goal, and **SLA** is a contract.
5. An **error budget** is how much may fail. For 99.9%, it is 43 minutes per month.
6. Alert on what **users feel**. Too many alerts are soon ignored.
7. Never use user IDs as metric labels.
8. Also watch business numbers, such as orders per minute.

## Quick check

### What are the four golden signals?
Latency, traffic, errors and saturation.

### The CPU is at 85%, and all pages are fast. Should somebody be woken up?
No. Users have no problem. Look at it during the day.

### How much downtime does 99.9% allow in 30 days?
About 43 minutes, which is 0.1% of 43,200 minutes.

### What is the difference between an SLO and an SLA?
An SLO is your own goal. An SLA is a promise in a contract, with a penalty.

### Why should the user ID not be a label?
Each user would create a new series of numbers. With millions of users, the system would run out of memory.

### Why is "no orders for 10 minutes" a good alert?
It finds problems that technical numbers may miss, such as a broken "Buy" button.

## Next

**Distributed Tracing.** Metrics say that checkout is slow. Logs show what each service wrote. But which of the seven services used up the time? Next, you will learn how to see that in one picture.
