## What and why

It is Friday evening. Your team wants to release a new version by hand:

1. Somebody runs the tests. Or says that they did.
2. They build the JAR file on their laptop.
3. They copy it to the first server and restart it. Then the second.
4. On the third server, they forget a setting.
5. Customers see errors, and nobody knows how to get the old version back.

After such an evening, people are afraid of releases. So they release less often. Then each release contains more changes, and more goes wrong. This makes them even more afraid.

> **In one minute:** With every change, a machine builds the app and runs all tests. If everything is fine, it can also release the new version, first to a few users and then to all. If the numbers get worse, it goes back to the old version. Small, boring releases are the goal.

Think of a car factory. No one checks the brakes only if they remember to. Each car goes over the same belt and gets the same tests. If something is wrong, the belt stops.

In the last lesson, Kubernetes replaced old Pods with new ones. Now you will learn how the new version gets there.

**What new problem does it bring?** You must write good tests. A machine that releases bad code quickly only makes problems faster.

## Three names that sound alike

| Name | What happens by itself | Who presses the button? |
| :--- | :--- | :--- |
| **Continuous Integration** (CI) | Build and test every change | |
| **Continuous Delivery** (CD) | Also: prepare everything for a release | A person |
| **Continuous Deployment** (CD) | Also: release it | Nobody |

"Integration" means bringing the work of all developers together. If ten people work alone for a month and then put everything together, it takes days. If they do it every day, it takes minutes.

It is like washing dishes. After each meal, it is quick. After a month, nobody wants to enter the kitchen.

**Which one should you choose?** Everyone should have CI. Continuous Delivery is a good goal for most teams. Continuous Deployment needs very good tests and good monitoring.

## The pipeline

The steps that every change goes through are called a **pipeline**:

```mermaid
flowchart TD
    A["Push to Git"] --> B["Build the app"]
    B --> C["Fast tests"]
    C --> D["Tests with a real MySQL"]
    D --> E["Build one image: shop:a1b2c3"]
    E --> F["Release to the test system"]
    F --> G["Release to customers"]
    C -->|"A test fails"| X["Stop and tell the developer"]
    D -->|"A test fails"| X
```

Three rules make a good pipeline:

1. **Fast tests first.** If something is broken, you want to know it after 1 minute, and not after 20.
2. **Build only once.** The same image goes to the test system and then to the customers. If you built it again, you would release something that nobody has tested.
3. **Give each image a unique name.** Use the short number of the Git commit, such as `shop:a1b2c3`. Then you always know which code is running.

Why not `latest`? When something breaks at night, you want to say, "Go back to `a1b2c3`". With `latest`, nobody knows what the last good version was.

## Three ways to release

The new version is ready. How do you bring it to 100,000 customers?

**The worst way:** stop everything, replace it and start again. The shop is offline, and if the new version is bad, everybody sees it.

### Rolling: one after the other

Replace a few servers at a time. This is what Kubernetes does by default, as you saw in the last lesson.

- **Good:** no extra servers needed, and no break.
- **Bad:** for some minutes, both versions run at the same time. Going back also takes some minutes.

### Blue-green: two complete systems

**Blue** is the old version, and all customers are there. **Green** is the new one, and it is ready next to it. When all checks are fine, the load balancer switches from blue to green.

- **Good:** going back takes seconds. You just switch again.
- **Bad:** for a while, you pay for twice as many servers.

### Canary: a few people first

Send 5% of the users to the new version, and watch the numbers. If all is well, continue with 25%, then 50% and then 100%.

```mermaid
flowchart TD
    A["New version: 5% of users"] --> B{"Errors and speed fine?"}
    B -->|"Yes"| C["25%, then 50%"]
    C --> D{"Still fine?"}
    D -->|"Yes"| E["100%"]
    B -->|"No"| F["Back to 0%"]
    D -->|"No"| F
```

The name comes from coal mines. Miners took a small bird, a canary, with them. It reacted to dangerous gas before people noticed anything.

Let's calculate why this helps. Your shop has 1,000 requests per second, and in the new version, every fifth request fails:

- **Everybody at once:** `1,000 × 20% = 200` errors per second.
- **Canary with 5%:** `50 × 20% = 10` errors per second.

You find the same mistake, but 190 fewer requests per second fail.

| | Rolling | Blue-green | Canary |
| :--- | :--- | :--- | :--- |
| Extra servers | Few | Twice as many | Few |
| Going back | Minutes | Seconds | Seconds to minutes |
| How many users see a mistake | More and more | All, until you switch | Only a few |
| How hard is it | Easy | Medium | Harder, needs good monitoring |

**Start with rolling.** It is enough for most teams.

## The database does not go back

This is the most important part of this lesson.

You rename the column `phone` to `mobile`. Then the new version has a mistake, and you go back to the old one. The old code looks for `phone`, but the column is gone. **Now the old version is broken too.**

Going back changes only the **code**. The database stays as it is.

There is a second problem. During a rolling release, both versions run at the same time. So the database must fit **both** of them.

The solution is to change the database in small steps. This is called **expand and contract**:

```mermaid
flowchart TD
    A["1. Add the column mobile, keep phone"] --> B["2. New code writes both, reads phone"]
    B --> C["3. Copy the old numbers to mobile"]
    C --> D["4. New code reads mobile, still writes both"]
    D --> E["5. Days later: code uses only mobile"]
    E --> F["6. Remove the column phone"]
```

After each step, the version before still works. So you can go back at any time.

It is like moving to a new flat. You do not give back the old key on the day you get the new one. First you move your things, and then you give back the old flat.

Yes, this makes more work than one line of SQL. But the shop never stops.

## Release and switch on are two things

Sometimes a new feature is in the code, but customers should not see it yet. For this, there are **feature flags**. A flag is a switch in the settings: "New checkout: on or off".

- You can release on Monday and switch it on on Thursday.
- You can switch it on only for your own employees first.
- If it makes problems, switch it off. You do not need a new release.

Remove old flags later. Otherwise, after a year, nobody knows which ones still matter.

## Spring Boot connection

A pipeline with **GitHub Actions**. The file is in your repository, in `.github/workflows/build.yml`:

```yaml
name: Build and test

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  packages: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "21"
          cache: maven

      - name: Build and run all tests
        run: ./mvnw -B verify

      - name: Build and push the image
        if: github.ref == 'refs/heads/main'
        run: |
          IMAGE=ghcr.io/my-team/shop:${{ github.sha }}
          echo "${{ secrets.GITHUB_TOKEN }}" | docker login ghcr.io -u ${{ github.actor }} --password-stdin
          docker build -t $IMAGE .
          docker push $IMAGE
```

- `on` says when it runs: for every pull request, and for every change in `main`.
- `./mvnw verify` builds the app and runs all tests. If one fails, everything stops here.
- The image is built only for `main`, and only if the tests were fine.
- `github.sha` is the number of the commit. This is the unique name.
- Passwords come from `secrets`, and never from the file itself.

This pipeline does Continuous Integration and prepares the image. The release to Kubernetes would be the next step. It could be as short as `kubectl set image`, or a tool such as **Argo CD** can do it.

For the database, use **Flyway**. You write each change as a numbered file:

```sql
-- V7__add_mobile.sql
ALTER TABLE users ADD COLUMN mobile VARCHAR(20) NULL;
```

At the start, Spring Boot runs all files that are new. Flyway remembers in a table which ones are done. **Never change a file that has already run.** Write a new one instead.

The column must be allowed to be empty (`NULL`). The old version does not know it and will not fill it.

## Real-world example

The website that you are reading right now works in this way. EdgeCase is on GitHub and is hosted by **Vercel**. When a change is pushed to `main`, Vercel builds the site and puts the new version online. If the build fails, the old version stays. If a new version is bad, you can go back to an older one with a few clicks.

Large companies do the same with many more steps. Some release hundreds of times per day. This sounds dangerous, but each release is tiny. If something breaks, there is only one small change to look at.

Compare this with one release per month and 200 changes in it. Which one caused the error?

## Trade-offs

| Good | Bad |
| :--- | :--- |
| Mistakes are found within minutes | You have to write and maintain tests |
| Releases become normal and quiet | The pipeline itself needs care |
| You can go back quickly | Database changes need more steps |
| Everybody uses the same way | Slow pipelines annoy everyone |

**For a small project:** start with one file that runs your tests for each push. This takes about half an hour and helps from the first day. Add the rest when you need it.

**If the pipeline takes 40 minutes**, people find ways around it. Try to stay under about 10 minutes. Run tests at the same time, and use the cache for Maven.

## Confusion trap

### Mistake 1: "If something goes wrong, we just go back"
**Wrong idea:** The old version worked, so it will work again.
**Correct idea:** Only the code goes back, and not the database. Change the database in steps, so that the old code still works.

### Mistake 2: "CI/CD means that nobody has to test"
**Wrong idea:** The machine takes care of it.
**Correct idea:** The machine runs only the tests that you have written. Without tests, it releases mistakes automatically.

### Mistake 3: "Build a new image for production"
**Wrong idea:** It is the same code, so it is the same.
**Correct idea:** A library may have a new version in the meantime. Release exactly the image that you tested.

## Interview tip

**Question:** "How do you release a new version without downtime?"

**A strong answer:**

> Each change is built and tested automatically, and becomes an image with the number of the commit. I would release it as a canary: first 5% of the users, while we watch errors and response times. If the numbers are good, we go on to 100%. If not, we send everyone back to the old version. Database changes come before that, in small steps that both versions can live with. So going back is always possible.

**Follow-up questions:**

- "How would you rename a column?" Add the new one, write both, copy the old data, read the new one, and remove the old one days later.
- "Rolling or blue-green?" Rolling is cheaper. Blue-green is better if you must be able to go back within seconds.
- "What if a test fails only sometimes?" Repair or remove it. If people get used to red tests, they also ignore real mistakes.

## Key takeaways

1. **CI** builds and tests every change. **CD** brings it to the customers.
2. Small releases are **safer** than large ones.
3. Build the image **once**, and give it a unique name.
4. **Rolling** is simple, **blue-green** goes back fastest, and **canary** protects most users.
5. Going back changes the code, but **not the database**.
6. Change the database with **expand and contract**.
7. **Feature flags** separate releasing from switching on.
8. Without good tests and monitoring, automation only makes mistakes faster.

## Quick check

### What is the difference between Continuous Delivery and Continuous Deployment?
With Delivery, a person presses the button for the release. With Deployment, it happens by itself.

### Why do we build the image only once?
So that customers get exactly what was tested.

### 2,000 requests per second, and 10% go to a new version where half of the requests fail. How many errors per second?
`2,000 × 10% = 200` requests, and half of them fail. That makes 100 per second. Without a canary, there would be 1,000.

### You rename a column and then go back to the old code. What happens?
The old code looks for the old name and fails. The database did not go back.

### Which way of releasing lets you go back within seconds, but needs twice as many servers?
Blue-green.

### A new feature makes problems, but it has a feature flag. What do you do?
Switch the flag off. You do not need a new release.

## Next

**You have finished the whole course.** You began with one request that travels to a server. Now you can design a system for millions of people, explain its weak points and bring it to your users safely.

Here is what helps most from now on:

1. **Practise aloud.** Take a case study, close the page and explain it in 45 minutes. Use a blank sheet of paper.
2. **Build something small.** A URL shortener with Spring Boot, MySQL and Redis in Docker Compose is a great start.
3. **Ask "why?"** For every box in a drawing, say which problem it solves. If you do not find one, remove the box.
