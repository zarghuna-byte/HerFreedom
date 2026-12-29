"""Settings, read from environment variables and the .env file."""

from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SHEROUTE_",
        env_file=REPO_ROOT / ".env",
        extra="ignore",  # .env also holds the frontend's VITE_ settings
        hide_input_in_errors=True,
    )

    secret_key: str = Field(min_length=32, repr=False)
    database_url: str = f"sqlite:///{REPO_ROOT / 'sheroute.db'}"
    data_dir: Path = REPO_ROOT / "data"
    # In the environment this is one line, separated by commas.
    allowed_origins: Annotated[list[str], NoDecode] = [
        "http://localhost:8010",
        "http://127.0.0.1:8010",
        "http://localhost:5183",
        "http://127.0.0.1:5183",
    ]
    # Goes into the Content-Security-Policy header, so only a scheme and host are allowed.
    tile_host: str = Field("https://tile.openstreetmap.org", pattern=r"^https?://[A-Za-z0-9.*:-]+$")

    # Optional. Without a host and a sender, SheRoute sends nothing, and says so.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = Field("", repr=False)
    smtp_password: str = Field("", repr=False)
    smtp_from: str = ""
    smtp_security: Literal["starttls", "tls", "none"] = "starttls"

    @field_validator("data_dir")
    @classmethod
    def data_dir_in_project(cls, value: Path) -> Path:
        return REPO_ROOT / value  # an absolute path stays as it is

    @field_validator("database_url")
    @classmethod
    def sqlite_file_in_project(cls, value: str) -> str:
        prefix, _, file = value.partition("sqlite:///")
        if prefix or not file or file == ":memory:":
            return value
        return f"sqlite:///{REPO_ROOT / file}"

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value
