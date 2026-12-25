## What and why

You tap "Request a ride". A few seconds later, you see a driver's name and a small car that moves towards you.

Behind this, there are two very different problems:

1. **Where is everybody?** 100,000 cars are moving, and their positions change all the time.
2. **Who gets which car?** Two people must never get the same driver.

The first one needs **speed**, and small mistakes are fine. The second one needs to be **exactly right**. The key to this design is to keep them apart.

> **In one minute:** The current positions of all drivers live in memory, because they change all the time and an old position is worthless. The map is divided into small cells, so that we search only nearby. Trips live in a normal database, where one careful update makes sure that a driver gets only one passenger.

Think of a taxi office. There is a whiteboard with magnets for the cars, and the magnets are moved all the time. There is also a book, in which every trip is written in ink. Nobody writes every move of every car into the book.

## What must it do?

### Functional requirements

1. Drivers report where they are, every few seconds.
2. Passengers see cars nearby.
3. A passenger requests a ride, and one driver gets it.
4. Both can follow the trip on a map.
5. The price is calculated at the end.

### Non-functional requirements

- **Fast search:** nearby drivers within 100 ms.
- **Never two passengers for one driver.**
- **Never lose a trip.** It is about money.
- **Separate cities:** a problem in Delhi must not stop Mumbai.

## Estimation

Assumptions:

- 100,000 drivers are online at the same time.
- Each reports a position every 4 seconds.
- 1 million trips per day.

| What | Calculation | Result |
| :--- | :--- | :--- |
| Positions | 100,000 / 4 | **25,000 per second** |
| New trips | 1 million / 100,000 seconds | **10 per second** |
| Memory for positions | 100,000 × 100 bytes | **10 MB** |

**So we need:**

- 25,000 position updates per second, but only 10 trips per second. These are two completely different kinds of work.
- All positions need only 10 MB. That fits easily into memory.
- The trips are easy for one MySQL database.

Here is a mistake that many people make: they see 25,000 writes per second and split the database. But positions do not belong in that database at all.

## API design

**A driver reports a position** over an open WebSocket:

```json
{ "type": "POSITION", "lat": 19.0760, "lon": 72.8777 }
```

**A passenger requests a ride:**

```http
POST /api/v1/trips
Idempotency-Key: 5d2f-91

{
  "pickup":      { "lat": 19.0760, "lon": 72.8777 },
  "destination": { "lat": 19.0896, "lon": 72.8656 }
}
```

```http
HTTP/1.1 202 Accepted
{ "tripId": 7001, "status": "SEARCHING" }
```

The answer comes **before** a driver has been found. The app then follows the trip through its open connection.

**A driver accepts:** `POST /api/v1/trips/7001/accept`

Why the idempotency key? If the passenger taps twice, they should not get two cars.

## Data model

**In Redis**, the whiteboard:

- `drivers:mumbai` → positions of all free drivers in Mumbai
- `alive:driver:55` → disappears by itself after 15 seconds

**In MySQL**, the book:

```sql
CREATE TABLE drivers (
    id       BIGINT PRIMARY KEY,
    city     VARCHAR(30) NOT NULL,
    status   VARCHAR(10) NOT NULL,
    trip_id  BIGINT NULL
);

CREATE TABLE trips (
    id           BIGINT PRIMARY KEY,
    passenger_id BIGINT NOT NULL,
    driver_id    BIGINT NULL,
    city         VARCHAR(30) NOT NULL,
    status       VARCHAR(12) NOT NULL,
    price        DECIMAL(10,2) NULL,
    created_at   TIMESTAMP NOT NULL
);
```

`status` in `drivers` is `OFFLINE`, `FREE` or `BUSY`. It changes only when a driver starts work or gets a trip, and not every 4 seconds.

## Simple design

```mermaid
flowchart TD
    D["Drivers"] --> S["Spring Boot"]
    P["Passengers"] --> S
    S --> M[("MySQL: positions and trips")]
```

Drivers save their position in MySQL. To find drivers nearby, we calculate the distance to each one and sort. For a small town with 50 drivers, this works perfectly.

## What breaks as traffic grows

1. **25,000 updates per second** keep the disk of MySQL busy, for data that is old 4 seconds later.
2. **Searching everybody.** Each request calculates 100,000 distances to find 10 cars.
3. **Two passengers, one driver.** Both see that driver 55 is free, and both get them.
4. **Ghost cars.** A driver's phone runs out of battery. The car stays on the map forever.

## Final architecture

```mermaid
flowchart TD
    D["Drivers"] --> L["Location service"]
    L --> R["Redis: positions"]
    P["Passengers"] --> T["Trip service"]
    T --> R
    T --> M[("MySQL: trips, drivers")]
    T --> X["Map service: travel times"]
    T --> K["Kafka: trip events"]
    K --> B["Payment, receipts, reports"]
```

- The **location service** takes 25,000 positions per second and writes only to memory.
- The **trip service** has little traffic, but must be exactly right.
- **Kafka** tells others when a trip is over.

Each city has its own data. A search in Mumbai never needs drivers from Delhi. The city is a perfect **shard key**.

## Deep dive 1: who is nearby?

### The idea: squares on a map

Imagine a paper map with a grid. To find a café near you, you do not read the whole map. You look at your square and the ones around it.

```mermaid
flowchart TD
    A["100,000 drivers"] --> B["Put the map into small cells"]
    B --> C["Which cell is the passenger in?"]
    C --> D["Look at this cell and its neighbours"]
    D --> E["About 30 drivers"]
    E --> F["Calculate exact distances only for them"]
```

We compare 30 drivers, and not 100,000.

**Why the neighbours too?** You may stand at the very edge of your cell. The nearest car could be 20 metres away, but on the other side of the line.

### Geohash

**Geohash** gives each square a short text, such as `te7ud`. Squares that begin with the same letters are usually near each other. A longer text means a smaller square.

So "Who is nearby?" becomes "Who has a code that begins with `te7u`?" An ordinary sorted index can answer this quickly.

**Redis** has this built in. You give it a position, and it finds everybody within 3 km.

### Hexagons

**Uber** created its own system, called **H3**, and shared it publicly. It uses hexagons, like the cells of a honeycomb.

Why hexagons? In a square grid, a neighbour at the side is closer than one at the corner. In a honeycomb, all six neighbours are equally far away. This makes calculations about areas more even.

**For an interview**, it is enough to explain one of them. Redis is the easy choice to begin with.

### The nearest car is not always the best

A car may be 300 metres away, but on the other side of a river. So we work in two steps:

1. Redis finds the 20 nearest cars in a straight line. This is quick.
2. A **map service** calculates the real travel time for these 20. This is slower, but exact.

Offer the ride to the driver who can be there first.

### Ghost cars

Each position report also renews the key `alive:driver:55`, which lives for only 15 seconds. If the phone is silent for longer, the key disappears.

When we search, we skip drivers without this key. A small job removes them from the map later.

## Deep dive 2: one driver, one passenger

Asha and Ravi request a ride at the same moment. For both, driver 55 is the best choice.

### The wrong way

```java
// WRONG
if (driver.getStatus() == FREE) {
    driver.setStatus(BUSY);
    driverRepository.save(driver);
}
```

Both requests check at the same moment. Both see "free". Both save. The driver now has two passengers.

You know this problem from the rate limiter. It is a **race condition**.

### The right way

Let the database check and change in **one** step:

```sql
UPDATE drivers
SET status = 'BUSY', trip_id = 7001
WHERE id = 55 AND status = 'FREE';
```

The important part is the last condition. The database handles these two updates one after the other:

```mermaid
sequenceDiagram
    participant A as Asha's request
    participant D as MySQL
    participant R as Ravi's request
    A->>D: Take driver 55 if free
    R->>D: Take driver 55 if free
    D-->>A: 1 row changed: you have them
    D-->>R: 0 rows changed: too late
    Note over R: Try the next driver
```

The number of changed rows tells you who won. There is no doubt, and no special lock is needed.

### Offering the ride

Drivers can say no. So we offer the trip to one driver and wait up to 15 seconds:

1. Remember in Redis: "Driver 55 has an offer for trip 7001", for 15 seconds. During this time, nobody else asks them.
2. If they accept, run the `UPDATE` from above.
3. If they refuse or do not answer, go to the next driver.

The entry in Redis is only a courtesy, so that drivers do not get three offers at once. **The real safety is the `UPDATE` in MySQL.** Even if Redis loses its data, nobody is booked twice.

### The life of a trip

```mermaid
stateDiagram-v2
    [*] --> SEARCHING
    SEARCHING --> ACCEPTED: A driver says yes
    SEARCHING --> CANCELLED: Nobody found
    ACCEPTED --> DRIVING: Passenger gets in
    ACCEPTED --> CANCELLED: Someone cancels
    DRIVING --> FINISHED: Arrived
```

Only these arrows are allowed. A finished trip can never be cancelled. Again, we put the old status into the condition: `WHERE id = 7001 AND status = 'ACCEPTED'`.

This way of thinking is called a **state machine**. It prevents many strange mistakes, such as a trip that ends before it has begun.

## Following the car

While the trip is running, the passenger wants to see the car:

1. The driver's phone reports a position every 4 seconds, as always.
2. The location service sees that this driver has a trip.
3. It passes the position on to the passenger's open connection.

If the two are connected to different servers, we need the same solution as in WhatsApp: look up the right server, or use Pub/Sub.

We also collect the positions of a running trip in Kafka. We need them later for the price, or if there is a complaint.

## Failure handling

| What happens | What we do |
| :--- | :--- |
| Redis loses all positions | Wait. After 4 seconds, all drivers have reported again |
| A driver drives through a tunnel | Show the last position. During a trip, wait longer before you give up |
| The driver gets no answer after "accept" | The app sends it again. The status shows that the trip is already theirs |
| The map service is down | Use the straight-line distance. It is less exact, but works |
| MySQL is down in one city | No new trips there. Other cities continue |
| No driver nearby | Search a wider area, and then say honestly that nobody is free |

Look at the first line. This is a rare and beautiful case: **the data repairs itself.** That is why we can keep it only in memory.

## How to present it in a 45-minute interview

| Time | What to do |
| :--- | :--- |
| 0 to 5 min | Agree: positions, search, matching, trip. No payment details |
| 5 to 10 min | Maths: 25,000 positions, but 10 trips per second |
| 10 to 20 min | Two separate parts: whiteboard and book |
| 20 to 35 min | Cells on the map, and then the double booking |
| 35 to 45 min | Ghost cars, cities and failures |

**Say early:** "Positions and trips are two different problems." With this sentence, half of the design is already clear.

## Spring Boot connection

The whiteboard, with the map commands of Redis:

```java
@Service
public class DriverLocations {

    private final StringRedisTemplate redis;

    public DriverLocations(StringRedisTemplate redis) {
        this.redis = redis;
    }

    public void report(String city, long driverId, double lon, double lat) {
        String id = String.valueOf(driverId);
        redis.opsForGeo().add("drivers:" + city, new Point(lon, lat), id);
        redis.opsForValue().set("alive:driver:" + id, "1", Duration.ofSeconds(15));
    }

    public List<Long> nearby(String city, double lon, double lat) {
        var options = RedisGeoCommands.GeoSearchCommandArgs
                .newGeoSearchArgs().sortAscending().limit(20);

        var found = redis.opsForGeo().search(
                "drivers:" + city,
                GeoReference.fromCoordinate(lon, lat),
                new Distance(3, Metrics.KILOMETERS),
                options);

        return found.getContent().stream()
                .map(result -> result.getContent().getName())
                .filter(id -> Boolean.TRUE.equals(redis.hasKey("alive:driver:" + id)))
                .map(Long::valueOf)
                .toList();
    }
}
```

- **Longitude comes first** in Redis, and then latitude. Many people mix them up, and their cars are suddenly in the ocean.
- `search` finds the 20 nearest within 3 km.
- The `filter` removes ghost cars. For real traffic, check all keys in one request.
- When a driver gets a trip, remove them from `drivers:mumbai`, so that others do not see them.

The book, with one careful update:

```java
public interface DriverRepository extends JpaRepository<Driver, Long> {

    @Modifying
    @Query("""
           update Driver d
           set d.status = 'BUSY', d.tripId = :tripId
           where d.id = :driverId and d.status = 'FREE'
           """)
    int takeIfFree(@Param("driverId") Long driverId, @Param("tripId") Long tripId);
}
```

```java
@Transactional
public void accept(long tripId, long driverId) {
    if (drivers.takeIfFree(driverId, tripId) == 0) {
        throw new DriverNotFreeException();
    }
    if (trips.acceptIfSearching(tripId, driverId) == 0) {
        throw new TripNoLongerOpenException();   // undoes the first update too
    }
}
```

There are two checks. The driver must be free, **and** the trip must still be open. Maybe the passenger has cancelled one second earlier. Then the exception undoes both changes, and the driver is free again.

Both exceptions must be `RuntimeException`s, because Spring undoes the transaction only for these by default.

## Real-world example

**Uber** published H3 as open source, and explains in its engineering blog how hexagons help to compare supply and demand in different parts of a city.

That comparison is also the basis for prices that rise when many people need a car. If a cell has 50 requests and 5 free drivers, the price there goes up. This attracts more drivers.

Our design with Redis and MySQL is an illustration, and not a description of Uber's own servers.

## Trade-offs

| Decision | We chose | We gave up |
| :--- | :--- | :--- |
| Positions only in memory | Very fast | They are gone after a crash, for 4 seconds |
| Report every 4 seconds | Little traffic and battery | The car jumps a bit on the map |
| Search in cells | We look at 30 cars, not 100,000 | Cells must have a sensible size |
| One offer at a time | Fair and simple | Slower than asking 5 drivers at once |
| Data separated by city | Problems stay in one place | Trips between cities need extra care |

The app can hide the second one. It draws a smooth line between two positions, so the car seems to drive and not to jump.

## Confusion trap

### Mistake 1: "Save every position in MySQL"
**Wrong idea:** Data belongs in the database.
**Correct idea:** A position is worthless after 4 seconds. Keep the current one in memory. Collect old ones through Kafka if you need them.

### Mistake 2: "Check in Java whether the driver is free"
**Wrong idea:** An `if` before saving is enough.
**Correct idea:** Two requests can check at the same time. Put the check into the `WHERE` part of the update.

### Mistake 3: "Look only in the passenger's own cell"
**Wrong idea:** Nearby means the same cell.
**Correct idea:** The nearest car may be just across the line. Always look at the neighbours too.

## Interview tip

**Question:** "How do you make sure that two passengers do not get the same driver?"

**A strong answer:**

> I do not check in the application, because two requests could check at the same moment. The database does it in one step: set the driver to busy, but only where the status is still free. If one row was changed, this passenger has the driver. If no row was changed, someone else was faster, and we ask the next driver. I also keep a short entry in Redis so that a driver gets only one offer at a time, but the real safety is in the database.

**Follow-up questions:**

- "How do you find drivers nearby?" The map is divided into cells. I look at the passenger's cell and its neighbours, for example with the map commands of Redis.
- "What happens if Redis crashes?" The drivers report again within 4 seconds, so the map fills up by itself.
- "How do you split the data?" By city. Passengers and drivers are always in the same one.

## Key takeaways

1. **Positions** and **trips** are two different problems. Keep them apart.
2. Positions change all the time, so keep them **in memory**.
3. Divide the map into **cells** and search only nearby.
4. Always look at the **neighbouring** cells too.
5. A driver is taken with **one update** that includes "only if free".
6. A key with a short life removes **ghost cars**.
7. A **state machine** allows only sensible steps in a trip.
8. The **city** is a natural way to split the data.

## Quick check

### 60,000 drivers report every 3 seconds. How many positions arrive per second?
`60,000 / 3 = 20,000` per second.

### Why do positions not belong in MySQL?
They change every few seconds, and an old one is useless. Memory is much faster for this.

### Why do we search the neighbouring cells too?
The passenger may stand at the edge of a cell, and the nearest car may be in the next one.

### Two requests try to take driver 55. How do you know who won?
The update changes one row for the winner and no row for the other.

### A driver's phone is switched off. How does the car disappear from the map?
The key `alive:driver:55` is not renewed and disappears after 15 seconds. The search then skips this driver.

### Redis loses all positions. How long does it take to repair?
About 4 seconds, because every driver sends a new position by then.

## Next

**Zomato.** Uber brings one passenger and one driver together. Next, you will add a third side: a restaurant that must cook the food before anyone can pick it up.
