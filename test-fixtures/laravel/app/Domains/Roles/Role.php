<?php

namespace App\Domains\Roles;

use App\Contracts\ModelSchema\IHasModelSchema;

class Role implements IHasModelSchema {
	protected $table = 'roles';
}
