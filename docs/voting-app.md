# Example Voting App

This example deploys Docker's [Example Voting App](https://github.com/dockersamples/example-voting-app), an existing application with Python, Redis, .NET and Node.js components. It reuses the demo PostgreSQL database.

1. Start the cluster and install the demo applications.
2. Add two worker tabs and wait for both to become Ready.
3. In **Example Voting App**, deploy two voting workers.
4. Open voting and results. Submit a vote, or select **Queue 100 votes** to add 100 distinct voters, split evenly between Cats and Dogs.
5. In Headlamp, inspect the `voting-demo` namespace and worker logs to see each worker process votes.
6. Close one worker tab. Queued votes can still be processed by the surviving worker. The desired second replica waits for another worker node.
7. Add a replacement worker, then select **Deploy voting app** again to prepare its images. Kubernetes can place the waiting replica there.

The control node hosts the voting frontend, Redis and results page. A Deployment spreads its background workers across worker nodes with required pod anti-affinity. Workers share the Redis queue and write votes to PostgreSQL. Host aliases point to actual node addresses because this demo has no cluster DNS or overlay network. The results page uses Socket.IO HTTP polling through the browser's service worker.

The deploy action prepares ARM64 image archives and creates a `postgres` role in the existing demo database for the upstream application's connection settings. It does not replace the database or reset existing votes. **View manifest** shows the resources after this preparation; applying that manifest alone does not import the required images or initialize database access.

Only the background workers are distributed for failover. Keep the control tab, Redis and database node open. This upstream sample pops votes from Redis before committing them to PostgreSQL, so a worker killed at that exact point can lose an in-flight vote. It demonstrates parallel queue consumers, not an exactly-once or highly available database design. Redis and the rest of the browser cluster are ephemeral.

The static distribution includes pinned ARM64 archives for the upstream images. Their `latest` tag names are loaded locally from those pinned archives with `imagePullPolicy: Never`; deployment does not resolve mutable registry tags.
