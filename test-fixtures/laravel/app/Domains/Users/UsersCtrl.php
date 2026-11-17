<?php

namespace App\Domains\Users;

use App\Auth\Restricted;
use App\Http\Controllers\BaseInertiaCRUDController;

#[Restricted('admin', 'Administration')]
class UsersCtrl extends BaseInertiaCRUDController {
	public function __construct(User $model) {
	}

	public function edit() {
		return 'Admin/Users/Edit';
	}

	#[Restricted('reset')]
	public function reset() {
	}
}
