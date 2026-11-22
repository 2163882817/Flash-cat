-- 首次创建数据卷时由 postgres 镜像执行一次：在应用库之外创建集成测试库，实现库级隔离。
-- 脚本以镜像的 POSTGRES_USER 运行，新库所有者即该角色。
CREATE DATABASE lumi_test;
