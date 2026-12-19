FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends erofs-utils e2fsprogs && rm -rf /var/lib/apt/lists/*
WORKDIR /work
