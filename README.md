
# Queuemulator

**Background job systems** are used to process work asynchronously, outside the main execution flow of a web application or service. They allow tasks like sending emails, processing images, or handling data imports to be queued and executed by worker processes in the background, improving responsiveness and scalability. Examples include [Sidekiq](https://sidekiq.org), [BullMQ](https://bullmq.io) and [Celery](https://docs.celeryq.dev).

**Queuemulator** is an interactive simulator for understanding how background job systems behave in production. Use it to understand how adjusting the number of workers, enqueue rate, and processing time impacts throughput, utilization, backlog, and wait times. Give it a try at https://jensljungblad.github.io/queuemulator.

For more on the underlying theory, see [queueing theory](https://en.wikipedia.org/wiki/Queueing_theory).

Based on a hack project by [alanhala](https://github.com/alanhala), [andrelaszlo](https://github.com/andrelaszlo), and
[jensljungblad](https://github.com/jensljungblad).
