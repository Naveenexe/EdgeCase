## What and why

With Docker Compose, your whole shop runs on your laptop. Now real customers should use it. Where do you put it?

**First idea:** buy a server and put it in your office. But then:

- The power goes out, and your shop is offline.
- Diwali comes, and you need ten times as many servers. After that, they stand around unused.
- A hard disk breaks at 3 AM, and you have to change it.

**Better idea:** rent computers from a company that does nothing else. You pay for what you use. This is called **the cloud**.

> **In one minute:** AWS rents out computers, databases, storage and much more, by the hour or even by the second. You spread your app over at least two separate buildings, keep the database away from the internet, and give every part only the rights it needs.

Think of electricity. You do not run your own power plant. You plug in and pay for what you use.

**AWS** is Amazon's cloud, and one of the largest. Azure from Microsoft and Google Cloud offer nearly the same things under other names. What you learn here helps you with all three.

**What new problem does it bring?** There are more than 200 services, and the names are confusing. A small mistake can also be expensive. But for most apps, you need only about ten services, and you already know what they do.

## You already know the parts

Every row here was a lesson in this course:

| What you need | AWS name | Lesson |
| :--- | :--- | :--- |
| A computer | **EC2** | Web Request |
| Run containers | **ECS** or **EKS** | Docker, Kubernetes |
| Load balancer | **ALB** | Load Balancers |
| MySQL | **RDS** | Replication |
| Redis | **ElastiCache** | Caching and Redis |
| Large files | **S3** | Object Storage |
| CDN | **CloudFront** | CDN |
| Queue | **SQS**, or **MSK** for Kafka | Message Queues |
| Logs and alarms | **CloudWatch** | Logging, Monitoring |
| Who may do what? | **IAM** | Security |

Do not learn the names by heart. Think, "I need a queue", and then look up the name.

### Rented or managed?

You could rent an EC2 computer and install MySQL on it. Or you could use RDS.

| | MySQL on your own EC2 | RDS |
| :--- | :--- | :--- |
| Installing and updating | You | AWS |
| Backups | You | AWS, if you switch them on |
| Replacing a broken server | You | AWS |
| Price | Lower | Higher |

RDS is a **managed service**. It is like a flat with a caretaker. It costs more, but nobody calls you at 3 AM because of a broken pipe. For most teams, it is worth it.

## Regions and zones

Where are these computers?

- A **region** is a part of the world, such as Mumbai (`ap-south-1`).
- Each region has several **availability zones** (AZ). A zone is one or more data centres with their own power and network.

The zones of a region are far enough apart that a fire or a power cut hits only one. But they are close enough that data travels between them in about one or two milliseconds.

**The most important rule: always use at least two zones.**

```mermaid
flowchart TD
    U["Users"] --> LB["Load balancer: in both zones"]
    LB --> A1["Zone A: app, 2 copies"]
    LB --> A2["Zone B: app, 2 copies"]
    A1 --> D1[("Zone A: MySQL primary")]
    A2 --> D1
    D1 -->|"Copies every change"| D2[("Zone B: standby")]
```

If zone A fails, the load balancer sends everything to zone B. The standby database becomes the new primary, usually within one or two minutes. The shop has a short problem, but it survives.

**How do you choose a region?** Choose one near your users. Also ask whether the law says where the data must stay. Prices differ too.

## Your private network

Should everybody on the internet be able to talk to your database? Of course not.

In AWS, you get your own closed network, called a **VPC**. You divide it into parts, called **subnets**:

- **Public subnet:** can be reached from the internet. Only the load balancer belongs here.
- **Private subnet:** cannot be reached from outside. The app, MySQL and Redis belong here.

```mermaid
flowchart TD
    I["Internet"] -->|"Port 443"| LB
    subgraph PUB["Public subnet"]
        LB["Load balancer"]
    end
    subgraph PRI["Private subnet"]
        APP["App"]
        DB[("MySQL")]
    end
    LB -->|"Port 8080"| APP
    APP -->|"Port 3306"| DB
    I -.->|"Blocked"| DB
```

It is like a bank. Customers can enter the hall. The vault is in the back, and only certain employees may go there.

**Security groups** are the guards at each door. They say who may come in, and through which port:

| Door | Who may enter? |
| :--- | :--- |
| Load balancer | Everybody, port 443 |
| App | Only the load balancer, port 8080 |
| MySQL | Only the app, port 3306 |

Even if somebody learns the database password, they cannot reach the database from outside. This is **defense in depth** from the Security lesson.

## Who may do what?

Your app wants to save photos in S3. How does S3 know that it may?

**First idea:** create an access key, which is a kind of password, and write it into `application.yml`. Then someone pushes this file to GitHub. Programs search GitHub for such keys all day long. Within minutes, strangers may be running hundreds of servers, and you get the bill.

**Better idea: an IAM role.** You do not give the app a key. You give the **computer or the container** a role: "Whoever runs here may read and write photos in this one folder."

AWS then gives your app temporary keys that change by themselves every few hours. No key is stored anywhere, so none can be stolen from your code.

```mermaid
sequenceDiagram
    participant A as App with a role
    participant I as IAM
    participant S as S3
    A->>I: Which keys may I use?
    I-->>A: Temporary keys for a few hours
    A->>S: Save photo, with these keys
    Note over S: Allowed for this folder
    S-->>A: Saved
```

A key is like a copy of your front door key. If it is lost, everybody can come in. A role is like a visitor's badge. It is valid only for certain doors and only for today.

Give each role as few rights as possible:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::my-shop-photos/products/*"
    }
  ]
}
```

This role can read and write product photos. It cannot delete anything, and it cannot see other data. This is called **least privilege**.

**Your own account:** the first login of an AWS account may do everything. Protect it with a second factor and do not use it for daily work.

## Money: set an alarm on the first day

In the cloud, a small mistake can cost a lot. A forgotten test server runs for months. A bug starts 100 servers instead of 10.

- Create a **budget** with an email alarm, before you do anything else.
- Remember that an alarm only tells you. It does **not** stop the costs.
- Delete what you no longer need after practising. Databases, load balancers and network gateways also cost money when nobody uses them.
- Read the current rules for free use carefully. They have limits and can change.

## Spring Boot connection

Creating an upload link for S3, without any key in the code:

```java
@Configuration
public class AwsConfig {

    @Bean
    public S3Presigner s3Presigner(@Value("${aws.region}") String region) {
        return S3Presigner.builder()
                .region(Region.of(region))
                .build();
    }
}
```

Do you see what is missing? There is no key. The AWS library looks for access rights by itself, in several places. On AWS, it finds the **role** of the container. On your laptop, it finds the login of the AWS command line. The code is the same in both places.

The settings for production:

```yaml
aws:
  region: ap-south-1

spring:
  datasource:
    url: jdbc:mysql://${DB_HOST}:3306/shop
    username: ${DB_USER}
    password: ${DB_PASSWORD}
```

- `DB_HOST` is the address that RDS gives you. It stays the same when the standby takes over.
- `DB_PASSWORD` comes from **Secrets Manager**, the safe of AWS. ECS can read it there and give it to your container at the start.

**A detail about the switch to the standby:** the address stays the same, but the IP address behind it changes. Java must not remember the old one for too long. Also, the connection pool must notice that its old connections are dead. Test this once, before it happens for real.

## Real-world example

Here is a typical shop in Mumbai. It is an illustrative example:

1. A customer opens the website. Photos come from **CloudFront**.
2. The request reaches the **load balancer** in two zones.
3. The app runs on **ECS**, with two copies in each zone.
4. Orders go to **RDS**, and popular products come from **ElastiCache**.
5. Photos are in **S3**.
6. **CloudWatch** sends a message when there are too many errors.

One afternoon, zone A loses its power. The load balancer notices that two copies do not answer, and uses the other two. RDS switches to the standby. ECS starts two new copies in zone B. Customers see some errors for a minute or two, and then everything works again.

No engineer had to do anything. But somebody **prepared** it: two zones, two copies and the option "Multi-AZ" for the database.

## Trade-offs

| Good | Bad |
| :--- | :--- |
| You can start in minutes | With steady, heavy use, it can cost more than your own servers |
| You can grow and shrink | Bills are hard to predict |
| Managed services save a lot of work | Moving to another cloud later is work |
| Many regions around the world | A lot to learn |

**Do you need AWS for a small project?** Often not. Services such as Vercel, Railway or Render are easier. AWS makes sense when you need more control, more services or more size.

## Confusion trap

### Mistake 1: "RDS is managed, so I do not have to do anything"
**Wrong idea:** AWS takes care of everything.
**Correct idea:** You must switch on the second zone and choose how long backups are kept. And you should try once whether you can really restore a backup.

### Mistake 2: "Region and availability zone are the same"
**Wrong idea:** I use Mumbai, so I am safe.
**Correct idea:** If everything runs in **one** zone of Mumbai, one power cut is enough. Use at least two zones.

### Mistake 3: "I put the access key into the settings, but the repository is private"
**Wrong idea:** Nobody else can see it.
**Correct idea:** Repositories get copied, shared and sometimes made public. Use a role, and there is no key to lose.

## Interview tip

**Question:** "How would you run a Spring Boot app on AWS so that it survives failures?"

**A strong answer:**

> I would run the app in containers on ECS, with at least two copies in two availability zones. A load balancer is in front, and it is the only part that can be reached from the internet. The app and the database are in private subnets. For MySQL, I would use RDS with Multi-AZ, so that a standby in the second zone can take over. Files go to S3. The app gets its rights through an IAM role, so there are no keys in the code. And I would set alarms for errors and for costs.

**Follow-up questions:**

- "Why ECS and not Kubernetes?" It is easier. If the team already knows Kubernetes or uses several clouds, EKS makes sense.
- "Is a standby the same as a read replica?" No. A classic standby only waits for a failure. A read replica answers read requests.
- "What if the whole region fails?" Then you need a second region. That costs much more, so only important systems do it.

## Key takeaways

1. The cloud lets you **rent** computers and services and pay for what you use.
2. You know the parts already. Only the **names** are new.
3. **Managed services** cost more money but save a lot of work.
4. Always use at least **two availability zones**.
5. Only the load balancer is **public**. The app and the database are private.
6. Use **IAM roles**, and never write keys into code.
7. Give each part **as few rights as possible**.
8. Create a **cost alarm** on the first day.

## Quick check

### What is the difference between a region and an availability zone?
A region is a part of the world, such as Mumbai. It contains several zones with separate power and network.

### Which part of your system should be reachable from the internet?
Only the load balancer, and the CDN for files. The app and the database stay private.

### Why is an IAM role better than an access key?
The keys behind a role are temporary and change by themselves. There is nothing in your code that could be stolen.

### Your app runs in two zones, but the database only in one. This zone fails. What happens?
The app is still there, but it has no database. So the shop is down. The database needs a second zone too.

### Does a budget alarm stop your servers when it gets too expensive?
No. It only sends a message. You must act yourself.

### You need a place for a million product photos. Which service do you choose?
S3, with CloudFront in front of it.

## Next

**Kubernetes.** You now have servers in the cloud and containers to run on them. But who starts a container again when it crashes at night? Next, you will meet the tool that takes care of hundreds of containers.
