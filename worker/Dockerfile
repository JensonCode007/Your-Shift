# Build only from the private, verified staging directory. No remote ADD, RUN or package manager.
FROM node@sha256:9f6d5975c7dca860947d3915877f85607946403fc55349f39b4bc3688448bb6e
ADD tirion.tar.gz /opt/tirion/
WORKDIR /opt/shift
COPY --chmod=0444 policy.mjs adapter.mjs ipc.mjs pins.json /opt/shift/
USER 1000:1000
WORKDIR /tmp
ENTRYPOINT ["/usr/local/bin/node", "/opt/shift/ipc.mjs"]
CMD ["check"]
