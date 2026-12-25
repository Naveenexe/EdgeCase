## What and why

In the last lesson, **AWS Basics**, we ran our app in containers on cloud servers. A **container** is a package with your app and everything it needs to run.

A few containers are easy to look after by hand. Now imagine you have 8 services with 6 copies each. That is **48 containers on 10 servers**.

Two questions become hard:

1. A server crashes at 2:30 AM and takes 5 containers with it. Who starts them again somewhere else?
2. You release a new version. Who replaces the old containers one by one, so that users never see an error?

> **In one minute:** Kubernetes runs containers across many servers. You tell it what you want, such as "keep 3 copies of the order service running". It keeps checking, and fixes things when they do not match.

**What new problem does it bring?** Kubernetes has a lot to learn and look after. For a small app, it is often too much. We will come back to this.

You will often see it written as **K8s**, because there are 8 letters between the K and the s.

## The main idea: say what you want

Think of the air conditioner in your room. You set it to 24°C. You do not switch it on and off yourself. It keeps checking the temperature and corrects it.

Kubernetes works the same way:

1. You write down what you want: "3 copies of the order service". This is the **desired state**.
2. Kubernetes checks what is really running. This is the **actual state**.
3. If they are different, it fixes the difference.
4. It repeats this all the time.

If one copy crashes, there are 2 running but you asked for 3. So Kubernetes starts another one, even at 2:30 AM.

## The four building blocks

You can understand most of Kubernetes with four words:

| Word | What it is | Compare it to |
| :--- | :--- | :--- |
| **Pod** | One running copy of your app | A worker |
| **Deployment** | Keeps the right number of Pods running | The manager who replaces workers |
| **Service** | One fixed address for a group of Pods | The shop's phone number |
| **Ingress** | Sends outside traffic to the right Service | The reception desk |

The servers that Pods run on are called **nodes**. All the nodes together are called a **cluster**.

### Pod

A Pod usually holds one container. Each Pod gets its own IP address.

Pods are temporary. Kubernetes does not repair a broken Pod. It throws it away and creates a new one, with a **new IP address**.

### Deployment

You rarely create Pods yourself. You create a Deployment and say which version to run and how many copies. The Deployment creates the Pods and replaces them when they are lost.

### Service

Pod addresses keep changing, so how can other apps find them? A Service gives them one name that stays the same, such as `http://order-service:8080`. It sends each request to a Pod that is ready.

This solves the problem you met in **Service Discovery**, and Kubernetes gives it to you ready-made.

### Ingress

A normal Service can only be reached from inside the cluster. An Ingress holds the rules for outside traffic, such as "send `/orders` to `order-service`".

```mermaid
flowchart TD
    U["User"] --> I["Ingress: api.shop.com"]
    I -->|"/orders"| S["Service: order-service"]
    S -->|"picks one ready Pod"| P["3 Pods"]
    D["Deployment"] -.->|"keeps 3 running"| P
```

The solid arrows show the path of a user's request. The dotted arrow shows the Deployment looking after the Pods. User requests do not go through the Deployment.

## Two health checks: ready and alive

Kubernetes needs to know how your app is doing. It asks two different questions, called **probes**:

| | Readiness probe | Liveness probe |
| :--- | :--- | :--- |
| Question | Can you take requests now? | Are you stuck? |
| If the answer is bad | Stop sending requests to this Pod | Restart the container |
| Example | The app is still starting | The app is frozen and cannot recover |

Think of a shop worker. If they are on a break, you send customers to someone else. That is readiness. If they have fainted, you call for help. That is liveness.

**What breaks without a readiness probe?** Spring Boot may need 10 seconds or more to start. Kubernetes would send users to it too early, and they would see errors.

### Do not check the database in the liveness probe

Suppose liveness checks MySQL, and MySQL stops answering for a short time. Then:

1. All 20 Pods fail the check together.
2. Kubernetes restarts all 20.
3. MySQL comes back, but now every copy of your app is still starting.

A short problem has become a long one. Restarting your app does not fix MySQL. So use liveness only for problems that a restart can fix.

## Releasing a new version without downtime

You want to replace version 1.4 with version 1.5. If you stopped every old Pod first, the site would be down.

Instead, Kubernetes does a **rolling update**. It replaces Pods a few at a time:

1. Start one new Pod with version 1.5.
2. Wait until its readiness probe passes.
3. Start sending it requests.
4. Stop one old Pod, and let it finish the requests it already has.
5. Repeat until every Pod is new.

```mermaid
sequenceDiagram
    participant K as Kubernetes
    participant N as New Pod (1.5)
    participant O as Old Pod (1.4)
    Note over O: Handling user requests
    K->>N: Start
    K->>N: Are you ready?
    N-->>K: No, still starting
    K->>N: Are you ready?
    N-->>K: Yes
    Note over N: Starts getting requests
    K->>O: Please stop
    Note over O: Finishes its work, then exits
```

**What if version 1.5 is broken?** If it never becomes ready, it never gets any users. The update stops there, and enough old Pods keep running. You can then go back with `kubectl rollout undo`. (`kubectl` is the command-line tool for Kubernetes.)

## Memory, CPU and scaling

### Requests and limits

Many Pods share one server. One greedy Pod could slow down all the others, so each Pod has two settings:

- **Request:** what the Pod needs. Kubernetes uses it to choose a node with enough space.
- **Limit:** the most it may use. If a container goes over its **memory** limit, it is stopped and restarted. If it reaches its **CPU** limit, it is only slowed down.

### Adding copies automatically

The **HorizontalPodAutoscaler** (HPA) changes the number of Pods as traffic changes. For example: "Keep CPU use near 70%, with 3 to 10 copies."

Suppose 3 Pods are running at 140% of the CPU they requested. The target is 70%, so they have twice as much work as we want. The HPA goes from 3 to 6 Pods.

```mermaid
flowchart TD
    A["Traffic goes up"] --> B["3 Pods at 140% CPU"]
    B --> C["HPA: target is 70%, so double the Pods"]
    C --> D["6 Pods at about 70% CPU"]
    D --> E["Traffic drops later"]
    E --> F["HPA removes the extra Pods"]
```

## Spring Boot connection

First, add `spring-boot-starter-actuator`. It gives your app the health addresses that Kubernetes will call. Then add these settings:

```yaml
server:
  shutdown: graceful
spring:
  lifecycle:
    timeout-per-shutdown-phase: 20s
management:
  endpoint:
    health:
      probes:
        enabled: true
```

- `shutdown: graceful` means "finish current requests before stopping".
- `20s` is the longest it will wait for them.
- `probes.enabled` turns on `/actuator/health/readiness` and `/actuator/health/liveness`.

Next, describe the Deployment and the Service. Read the comments from top to bottom:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: order-service
spec:
  replicas: 3                      # keep 3 copies
  selector:
    matchLabels:
      app: order-service           # manage Pods with this label
  template:
    metadata:
      labels:
        app: order-service
    spec:
      containers:
        - name: order-service
          image: myorg/order-service:1.5
          ports:
            - containerPort: 8080
          resources:
            requests:
              cpu: "250m"          # a quarter of one CPU
              memory: "512Mi"
            limits:
              memory: "1Gi"        # stopped if it uses more
          readinessProbe:
            httpGet:
              path: /actuator/health/readiness
              port: 8080
            periodSeconds: 5       # ask every 5 seconds
          livenessProbe:
            httpGet:
              path: /actuator/health/liveness
              port: 8080
            initialDelaySeconds: 30   # give it time to start
            periodSeconds: 10
---
apiVersion: v1
kind: Service
metadata:
  name: order-service              # other apps use this name
spec:
  selector:
    app: order-service             # send requests to these Pods
  ports:
    - port: 8080
```

The label `app: order-service` connects everything. The Deployment and the Service both use it to find their Pods.

To apply the file, run:

```bash
kubectl apply -f order-service.yaml
```

## Real-world example

This is an illustrative story. An online shop has a sale at 6 PM.

1. At 5:55 PM, 3 order Pods are running.
2. At 6:00 PM, traffic jumps. The HPA adds more Pods, up to 10.
3. New Pods get requests only after they are ready.
4. At 6:20 PM, one server fails, and its 3 Pods are lost. The other 7 keep working, while Kubernetes starts 3 new ones on other servers.
5. At 9 PM, traffic drops and the extra Pods are removed.

Nobody had to log in to a server. But notice that scaling takes time, because each new Pod must start first. For a sale you know about, it is wise to add Pods early.

## Trade-offs

| | Kubernetes | Managed platform (AWS ECS, Google Cloud Run) |
| :--- | :--- | :--- |
| Good | Very flexible, works on any cloud, has many tools | Quick to start, much less to look after |
| Bad | A lot to learn and maintain | Fewer options, more tied to one company |
| Choose it when | You have many services and people to run it | You have a few services or a small team |

**A simple rule:** if you cannot name the problem Kubernetes solves for you, you probably do not need it yet.

## Confusion trap

### Mistake 1: "Kubernetes makes any app scale"
**Wrong idea:** I will run 10 copies of my app and it will handle 10 times the users.
**Correct idea:** If your app keeps logins in its own memory, a user who logs in on Pod 1 looks logged out on Pod 4. Keep shared data, such as sessions, in Redis or a database first.

### Mistake 2: "Readiness and liveness are the same"
**Wrong idea:** Both just check whether the app is healthy.
**Correct idea:** Failing readiness **pauses traffic**. Failing liveness **restarts the container**. Mixing them up can restart healthy apps.

### Mistake 3: "Every serious project needs Kubernetes"
**Wrong idea:** Good engineers use it from the first day.
**Correct idea:** For one or two services, a managed platform is faster and easier. Move later if you outgrow it.

## Interview tip

**Question:** "How does Kubernetes release a new version without downtime?"

**A strong answer:**

> It uses a rolling update. Kubernetes starts a new Pod and waits for its readiness probe to pass. Only then does the Service send it traffic. After that, it stops an old Pod, which finishes its current requests because we use graceful shutdown. It repeats this until all Pods are new. If the new version never becomes ready, the update stops and the old Pods keep serving users.

**Follow-up questions:**

- "Readiness or liveness: what is the difference?" Readiness controls traffic. Liveness controls restarts.
- "Why do we need a Service?" Pod addresses change, and a Service gives them one fixed name.
- "Would you use it for a new startup?" Usually not at first. Explain why, because this shows good judgement.

## Key takeaways

1. You tell Kubernetes **what you want**, and it keeps making that true.
2. A **Pod** is one running copy. A **Deployment** keeps the right number of Pods.
3. A **Service** gives Pods one fixed name. An **Ingress** brings in traffic from outside.
4. **Readiness** decides who gets traffic. **Liveness** decides who gets restarted.
5. Never check the database in the liveness probe.
6. A **rolling update** replaces Pods a few at a time, so users see no downtime.
7. The **HPA** adds and removes Pods as traffic changes.
8. Kubernetes is powerful but heavy. Small teams can often use something easier.

## Quick check

### You asked for 3 copies and one crashes. What happens?
The Deployment sees 2 running instead of 3 and creates a new Pod. You do not have to do anything.

### Why not call a Pod directly by its IP address?
Pods are temporary, and a new Pod gets a new address. A Service gives you a name that does not change.

### An app is still starting. Which probe protects users from it?
The readiness probe. Until it passes, the Service does not send requests to that Pod.

### Why is it risky to check MySQL in the liveness probe?
If MySQL has a short problem, every Pod fails the check and gets restarted together. That makes the problem bigger, and it does not fix MySQL.

### A container uses more memory than its limit. What happens?
It is stopped and restarted. The other Pods on the same server are protected.

### Users keep getting logged out after you go from 1 Pod to 5. Why?
Logins are probably stored in each Pod's own memory. Move the sessions to a shared place such as Redis.

## Next

**CI/CD.** Kubernetes can release a new version safely, but someone still has to build it, test it and start the release. In the final lesson, you will learn how to make all of that automatic.
