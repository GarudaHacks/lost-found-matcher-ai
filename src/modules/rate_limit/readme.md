# Rate Limit

To protect the proctected route from brute-force of `api_key`. The implementation for this uses in-memory `Map` to store the failed attempts. The `Map` is keyed by the client IP and the value is an array of timestamps of failed attempts.

## Reason

If you want to contribute to implement the redis, it's good, but me? I wouldn't, because this is best for internal purposes, use this `lost-found-matcher-ai` on top of your current lost and found implementation. 

My implementation is private IP -> private IP, so this is not exposed to public internet. 