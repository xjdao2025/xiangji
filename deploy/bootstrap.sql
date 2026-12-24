\set ON_ERROR_STOP on
-- Run once on the existing xjdao PG instance as the existing Rice login.
CREATE DATABASE xiangji;
REVOKE ALL ON DATABASE xiangji FROM PUBLIC;
\connect xiangji
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
