#!/usr/bin/env bash
# While the agent runs, pulls each image compose.yaml names that is not here yet.
# A pull inside "docker compose up" can stall with no timeout; a stalled pull here
# is cut after 120s and tried again, and compose then finds the image already here.
going() { [ -f .scratch/agent.pid ] && pgrep -s "$(cat .scratch/agent.pid)" -f copilot > /dev/null 2>&1; }
sleep 2
while going; do
  for image in $(timeout 20 docker compose config --images 2> /dev/null); do
    docker image inspect "$image" > /dev/null 2>&1 || timeout 120 docker pull -q "$image" > /dev/null 2>&1
  done
  sleep 30
done
