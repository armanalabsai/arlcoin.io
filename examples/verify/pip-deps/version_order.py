"""Orders release names the way Python packaging does."""

from packaging.version import Version


def newest(releases):
    return max(releases, key=Version)
