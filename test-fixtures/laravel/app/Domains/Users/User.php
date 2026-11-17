<?php

namespace App\Domains\Users;

use App\Contracts\ModelSchema\IHasModelSchema;
use App\Traits\HasUserstamps;
use Illuminate\Database\Eloquent\Casts\Attribute;

class User implements IHasModelSchema {
	use HasUserstamps;

	public function roles(): BelongsToMany {
		return $this->belongsToMany(\App\Domains\Roles\Role::class);
	}

	public function getFullNameAttribute(): string {
		return '';
	}

	protected function displayName(): Attribute {
		return Attribute::get(fn () => '');
	}
}
