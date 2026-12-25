## What and why

In this stage, we made our system survive failures, and learned to see inside it. But so far, we assumed that everybody is friendly. They are not.

A user logs in and opens `/orders/100`. They see their order. Then they change the address to `/orders/101`, and see the name, address and phone number of a **stranger**.

Nobody "hacked" anything. The code checked whether the user was logged in, but not whether the order was theirs. This is one of the most common security holes in real apps.

> **In one minute:** Security means asking two questions for every request: "Who are you?" and "Are you allowed to do this?" Protect passwords with a slow hash, encrypt all traffic, never trust input, and use several layers of protection.

## Two questions, two words

| | Authentication | Authorization |
| :--- | :--- | :--- |
| Question | Who are you? | May you do this? |
| In a hotel | Showing your passport at the desk | Your key opens only **your** room |
| If it fails | 401 | 403 |

Our example above is a hotel where every key opens every room.

This bug has a name: **IDOR**, or "insecure direct object reference". Newer lists call it **broken object level authorization**. The name is not important. The check is:

```mermaid
flowchart TD
    A["GET /orders/101"] --> B{"Logged in?"}
    B -->|"No"| C["401"]
    B -->|"Yes, user 42"| D{"Does order 101 belong to user 42?"}
    D -->|"No"| E["404 or 403"]
    D -->|"Yes"| F["Show the order"]
```

Many teams answer 404 here. A 403 would tell a stranger that the order exists.

## How to store passwords

**Never save the password itself.** If someone steals your database, they have the passwords of all your users. Many people use the same one for their email and their bank.

### Hashing

A **hash** turns a password into a long, strange text. It works in one direction only. You cannot calculate the password from the hash.

When the user logs in, you hash what they typed and compare the two hashes.

### Fast hashes are the wrong ones

SHA-256 is a well-known hash, and it is very **fast**. That sounds good, but it is bad here. An attacker with a strong graphics card can try **billions** of passwords per second.

So we use hashes that are **slow on purpose**, such as **bcrypt** or **Argon2**. One attempt takes about 100 to 250 ms.

- For one user who logs in, this is nothing.
- For an attacker who wants to try a billion passwords, it takes years.

These hashes also add a random text to each password, called a **salt**. So two users with the same password have different hashes.

**Does this create a new problem?** Yes. Slow hashes use a lot of CPU. If someone sends thousands of login requests per second, your servers are busy only with hashing. So limit the number of login attempts.

## Staying logged in

After the login, how does the server remember the user? You saw both ways briefly in the Load Balancers lesson.

### Session: a number and a list

The server creates a random number, saves "this number belongs to user 42" in Redis, and gives the number to the browser.

It is like a cloakroom ticket. The ticket itself says nothing. The staff must look it up.

- **Good:** delete the entry, and the user is logged out **immediately**.
- **Bad:** every request needs a look into Redis.

### JWT: a signed card

A **JWT** (JSON Web Token) contains the information itself: "user 42, valid until 15:00". The server signs it, so nobody can change it without being noticed.

It is like a concert wristband. The staff look at it and know that you paid. They do not need a list.

- **Good:** any service can check it without asking anyone.
- **Bad:** you cannot easily take it back. It is valid until it expires.

### The usual combination

Suppose somebody's phone is stolen. With a JWT that is valid for 30 days, the thief has 30 days. So most systems use two tokens:

| Token | Valid for | Used for |
| :--- | :--- | :--- |
| **Access token** (JWT) | 5 to 15 minutes | Every request |
| **Refresh token** | Days or weeks | Only to get a new access token |

```mermaid
sequenceDiagram
    participant A as App
    participant L as Login service
    participant O as Order service
    A->>L: Email and password
    L-->>A: Access token and refresh token
    A->>O: Request with the access token
    O-->>A: Data
    Note over A: 10 minutes later: expired
    A->>L: Refresh token
    Note over L: Still allowed? Check the list
    L-->>A: New access token
```

The refresh token is saved in a list on the server. If you delete it, the thief can stay logged in for only a few more minutes.

### A JWT is not secret

Its content is only **encoded**, not encrypted. Anyone who has it can read it. So never put a password or private data inside. The signature protects it from being **changed**, not from being **read**.

## Never trust input

Imagine this code:

```java
// WRONG
String sql = "SELECT * FROM users WHERE email = '" + email + "'";
```

A normal person enters `asha@mail.com`. An attacker enters `' OR '1'='1`. The query then becomes:

```sql
SELECT * FROM users WHERE email = '' OR '1'='1'
```

`'1'='1'` is always true, so it returns **all** users. This is called **SQL injection**.

**The fix:** never build SQL by joining text. With Spring Data JPA, parameters are sent separately from the query, so the database treats them as plain text and never as commands.

The general rule: check everything that comes from outside. Check on the **server**, because anyone can call your API without your app.

## Several layers

No single protection is perfect. So use several, like a castle with a moat, a wall and guards:

```mermaid
flowchart TD
    A["Request"] --> B["CDN and firewall: block attacks"]
    B --> C["Gateway: HTTPS, request limits, token check"]
    C --> D["Service: check input and ownership"]
    D --> E["Database: only the rights it needs"]
```

This is called **defence in depth**. A few more rules belong to it:

- **HTTPS everywhere.** Without it, anyone in the same café network could read the traffic.
- **Least privilege.** Every program gets only the rights it needs. A service that only reads products must not be able to delete tables. Then a bug there does less damage.
- **Secrets in a secret manager**, as you learned in the Config Server lesson.
- **Update your libraries.** Many attacks use holes that were fixed long ago.

## Spring Boot connection

The basic setup:

```java
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    SecurityFilterChain security(HttpSecurity http) throws Exception {
        return http
                .csrf(csrf -> csrf.disable())
                .sessionManagement(s ->
                        s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(a -> a
                        .requestMatchers("/auth/login", "/actuator/health").permitAll()
                        .anyRequest().authenticated())
                .oauth2ResourceServer(o -> o.jwt(Customizer.withDefaults()))
                .build();
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(12);
    }
}
```

- `anyRequest().authenticated()` means that everything needs a login, except what you allow. This is safer than the other way round. If you forget something, it is locked and not open.
- `12` is how slow bcrypt should be. Each step up doubles the time.
- **`csrf.disable()` is only correct here** because the token is sent in a header. If you keep the login in a **cookie**, the browser sends it automatically, even when another website starts the request. This attack is called **CSRF**, and then you must leave the protection on.

And the check that prevents our example:

```java
@GetMapping("/orders/{id}")
public OrderDto getOrder(@PathVariable Long id, @AuthenticationPrincipal Jwt jwt) {
    Long userId = Long.valueOf(jwt.getSubject());

    return orderRepository.findByIdAndUserId(id, userId)
            .map(OrderDto::from)
            .orElseThrow(OrderNotFoundException::new);
}
```

`findByIdAndUserId` searches for the order **and** the owner in one query. If the order belongs to someone else, nothing is found. You cannot forget the check, because it is part of the query.

**Never take the user ID from the request**, such as `?userId=42`. Anyone can change it. Take it from the token.

## Real-world example

"Continue with Google" is a good example of not doing everything yourself:

1. Your app sends the user to Google.
2. The user logs in **there**. Your app never sees the password.
3. Google sends your app a signed answer: "This is asha@gmail.com."

This uses a standard called **OpenID Connect**, which is built on **OAuth 2.0**. You have less to protect, because you store no passwords for these users.

You still have to check yourself what the user may do in **your** app.

## Trade-offs

| | Session in Redis | JWT |
| :--- | :--- | :--- |
| Log out immediately | Yes | Not easily |
| Check without asking anyone | No | Yes |
| Size | Small | Larger |
| Good for | One website | Many services and mobile apps |

Security always costs something: time, comfort or money. A bank asks for a second code, and a news site does not. Ask what could happen in the worst case, and protect that first.

## Confusion trap

### Mistake 1: "The user is logged in, so they may see this"
**Wrong idea:** The login is the only check.
**Correct idea:** Also check that this order, file or message belongs to them.

### Mistake 2: "Nobody can read a JWT, because it is signed"
**Wrong idea:** Signed means secret.
**Correct idea:** Anyone can read it. The signature only shows whether it was changed.

### Mistake 3: "SHA-256 is secure, so I use it for passwords"
**Wrong idea:** A strong hash is good for everything.
**Correct idea:** It is too fast. Use bcrypt or Argon2, which are slow on purpose.

### Mistake 4: "The app checks the input, so the server does not have to"
**Wrong idea:** Bad data cannot arrive.
**Correct idea:** Attackers do not use your app. They call your API directly.

## Interview tip

**Question:** "How do you secure this API?"

**A strong answer:**

> All traffic uses HTTPS. The gateway checks tokens and limits requests, especially logins. Passwords are hashed with bcrypt or Argon2. After the login, the client gets a short access token and a refresh token that we can cancel. Each service checks that the data belongs to the user, for example with a query for both the order ID and the user ID. I would use parameterised queries, check all input on the server, give each service only the database rights it needs and keep secrets in a secret manager.

**Follow-up questions:**

- "How do you log out a user with a JWT?" Delete the refresh token. The access token expires after a few minutes. If it must be immediate, keep a list of blocked tokens.
- "What is the difference between 401 and 403?" 401: we do not know who you are. 403: we know, but you may not do this.
- "Why is bcrypt slow?" So that attackers can try only a few passwords per second.

## Key takeaways

1. **Authentication** asks who you are. **Authorization** asks what you may do.
2. Always check that the data **belongs** to the user.
3. Store passwords only as **bcrypt** or **Argon2** hashes.
4. A **JWT** is signed, not secret. Never put private data in it.
5. Use short access tokens, and refresh tokens that you can cancel.
6. Never build SQL by joining text.
7. Give every program only the rights it needs.
8. Use several layers, because each one can fail.

## Quick check

### A logged-in user opens another user's order by changing the number in the address. What is missing?
The check that the order belongs to them. Being logged in is not enough.

### Why is SHA-256 a bad choice for passwords?
It is very fast, so attackers can try billions of passwords per second.

### Can you read the content of a JWT without the key?
Yes. It is only encoded. The key is needed to create or check the signature.

### Why is an access token valid for only a few minutes?
If it is stolen, the thief can use it only for a short time.

### What makes `"... WHERE email = '" + email + "'"` dangerous?
The input can contain SQL and change the query. This is SQL injection.

### Why does the server have to check input that the app has already checked?
Anyone can call the API directly, without using the app.

## Next

**URL Shortener.** You have finished Stage 4, and you now know all the building blocks. In Stage 5, you will put them together and design complete systems, as in a real interview.
