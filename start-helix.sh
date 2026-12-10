#!/bin/sh
cd /home/ivan/updated || exit 1
# Four threads are not enough when 50 bots resolve hosts while the website reads
# a file. Static pages are cached in memory now; this keeps the remaining disk
# and DNS work from queueing a request behind a reconnect burst.
export UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-16}"
# Same runtime as restart_helix.sh (rollback: NODE=node).
NODE=/home/ivan/node22/bin/node
export NODE_OPTIONS="--max-semi-space-size=32"
exec "$NODE" index.js >> /home/ivan/updated/bot.out.log 2>&1
